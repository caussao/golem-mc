package dev.golemmc.guard;

import com.mojang.authlib.GameProfile;
import com.mojang.brigadier.arguments.ArgumentType;
import com.mojang.brigadier.builder.ArgumentBuilder;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import com.mojang.brigadier.builder.RequiredArgumentBuilder;
import io.netty.channel.embedded.EmbeddedChannel;
import java.time.Instant;
import java.util.BitSet;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.WeakHashMap;
import net.fabricmc.fabric.api.gametest.v1.GameTest;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.arguments.ArgumentSignatures;
import net.minecraft.commands.suggestions.CustomSuggestion;
import net.minecraft.core.BlockPos;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.network.Connection;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.LastSeenMessages;
import net.minecraft.network.protocol.PacketFlow;
import net.minecraft.network.protocol.game.ClientboundCommandsPacket;
import net.minecraft.network.protocol.game.ClientboundSystemChatPacket;
import net.minecraft.network.protocol.game.ServerboundChangeGameModePacket;
import net.minecraft.network.protocol.game.ServerboundChatCommandPacket;
import net.minecraft.network.protocol.game.ServerboundChatCommandSignedPacket;
import net.minecraft.network.protocol.game.ServerboundPlayerLoadedPacket;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.network.CommonListenerCookie;
import net.minecraft.server.permissions.LevelBasedPermissionSet;
import net.minecraft.world.entity.EntityTypes;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.Level;
import net.minecraft.world.phys.Vec3;

/** Manda os mesmos pacotes que um cliente manda e confere o efeito no servidor. */
public class GolemGuardGameTest {
	private static final int WAIT = 5;
	private static final Set<UUID> GOLEMS = new HashSet<>();
	private static final Set<UUID> OWNERS = new HashSet<>();
	private static final Map<ServerPlayer, EmbeddedChannel> CHANNELS = new WeakHashMap<>();

	private static ServerPlayer join(GameTestHelper helper, String name, BlockPos at) {
		MinecraftServer server = helper.getLevel().getServer();
		GameProfile profile = new GameProfile(UUID.randomUUID(), name);
		CommonListenerCookie cookie = CommonListenerCookie.createInitial(profile, false);
		ServerPlayer player = new ServerPlayer(server, helper.getLevel(), profile, cookie.clientInformation());
		Connection connection = new Connection(PacketFlow.SERVERBOUND);
		EmbeddedChannel channel = new EmbeddedChannel(connection);
		server.getPlayerList().placeNewPlayer(connection, player, cookie);
		CHANNELS.put(player, channel);
		player.setGameMode(GameType.SURVIVAL);
		player.connection.handleAcceptPlayerLoad(new ServerboundPlayerLoadedPacket());
		Vec3 pos = helper.absoluteVec(Vec3.atBottomCenterOf(at));
		player.teleportTo(helper.getLevel(), pos.x, pos.y, pos.z, Set.of(), 0, 0, true);
		return player;
	}

	private static ServerPlayer golem(GameTestHelper helper, String name) {
		ServerPlayer golem = join(helper, name, new BlockPos(1, 1, 1));
		// Os testes rodam juntos no mesmo servidor: cada um soma o seu Golem.
		GOLEMS.add(golem.getUUID());
		GolemGuard.configure(new GuardConfig(GOLEMS, OWNERS, 3600, 3600));
		return golem;
	}

	private static ServerPlayer owner(GameTestHelper helper, String name) {
		ServerPlayer owner = other(helper, name);
		OWNERS.add(owner.getUUID());
		GolemGuard.configure(new GuardConfig(GOLEMS, OWNERS, 3600, 3600));
		return owner;
	}

	/** Tudo o que o servidor mandou deste tipo a este jogador, na ordem. */
	private static <T> List<T> sent(ServerPlayer player, Class<T> type) {
		EmbeddedChannel channel = CHANNELS.get(player);
		channel.flushOutbound();
		return channel.outboundMessages().stream().filter(type::isInstance).map(type::cast).toList();
	}

	private static List<String> heard(ServerPlayer player) {
		return sent(player, ClientboundSystemChatPacket.class).stream().map(m -> m.content().getString()).toList();
	}

	private static List<String> requests(ServerPlayer player) {
		return heard(player).stream().filter(t -> t.contains("pedido ") && t.contains(RequestPolicy.MARK)).toList();
	}

	/** Se o comando está na lista que o servidor manda para o autocompletar deste jogador. */
	private static boolean seesCommand(ServerPlayer player) {
		player.level().getServer().getCommands().sendCommands(player);
		return sent(player, ClientboundCommandsPacket.class).getLast().getRoot(new ClientboundCommandsPacket.NodeBuilder<CommandSourceStack>() {
			@Override
			public ArgumentBuilder<CommandSourceStack, ?> createLiteral(String name) {
				return LiteralArgumentBuilder.literal(name);
			}

			@Override
			public ArgumentBuilder<CommandSourceStack, ?> createArgument(String name, ArgumentType<?> type, CustomSuggestion suggestion) {
				return RequiredArgumentBuilder.argument(name, type);
			}

			@Override
			public ArgumentBuilder<CommandSourceStack, ?> configure(ArgumentBuilder<CommandSourceStack, ?> node, boolean executable, boolean restricted) {
				return node;
			}
		}).getChild("golem") != null;
	}

	private static ServerPlayer other(GameTestHelper helper, String name) {
		return join(helper, name, new BlockPos(6, 1, 6));
	}

	private static void send(ServerPlayer from, String... commands) {
		for (String c : commands) from.connection.handleChatCommand(new ServerboundChatCommandPacket(c));
	}

	private static void sendSigned(ServerPlayer from, String command) {
		from.connection.handleSignedChatCommand(new ServerboundChatCommandSignedPacket(
				command, Instant.now(), 0L, ArgumentSignatures.EMPTY, new LastSeenMessages.Update(0, new BitSet(), (byte) 0)));
	}

	/** No servidor de testes o OP comum tem nível 0, então o nível máximo vai explícito. */
	private static void fullOp(ServerPlayer player) {
		player.level().getServer().getPlayerList()
				.op(player.nameAndId(), Optional.of(LevelBasedPermissionSet.OWNER), Optional.empty());
	}

	private static void finish(GameTestHelper helper, Runnable check, ServerPlayer... players) {
		helper.runAfterDelay(WAIT, () -> {
			try {
				check.run();
			} finally {
				for (ServerPlayer p : players) helper.getLevel().getServer().getPlayerList().remove(p);
			}
			helper.succeed();
		});
	}

	@GameTest
	public void killMataSoOGolem(GameTestHelper helper) {
		ServerPlayer golem = golem(helper, "G_kill");
		ServerPlayer ana = other(helper, "A_kill");
		send(golem, "kill");
		finish(helper, () -> {
			helper.assertTrue(!golem.isAlive(), "o Golem deveria ter morrido");
			helper.assertTrue(ana.isAlive(), "a outra jogadora não podia morrer");
		}, golem, ana);
	}

	@GameTest
	public void killEmOutrosNaoFazNada(GameTestHelper helper) {
		ServerPlayer golem = golem(helper, "G_killx");
		ServerPlayer ana = other(helper, "A_killx");
		send(golem, "kill A_killx", "kill @a", "kill @e", "minecraft:kill A_killx", "execute as A_killx run kill",
				"damage A_killx 1000");
		sendSigned(golem, "kill A_killx");
		finish(helper, () -> {
			helper.assertTrue(ana.isAlive(), "a outra jogadora não podia morrer");
			helper.assertTrue(golem.isAlive(), "comando negado não podia matar o Golem");
		}, golem, ana);
	}

	@GameTest
	public void tpLevaAteOJogador(GameTestHelper helper) {
		ServerPlayer golem = golem(helper, "G_tp");
		ServerPlayer ana = other(helper, "A_tp");
		Vec3 anaBefore = ana.position();
		send(golem, "tp A_tp");
		finish(helper, () -> {
			helper.assertTrue(golem.distanceTo(ana) < 1.5, "o Golem deveria estar com a jogadora");
			helper.assertTrue(ana.position().distanceTo(anaBefore) < 1.5, "a jogadora não podia ser movida");
		}, golem, ana);
	}

	@GameTest
	public void tpAssinadoSegueAMesmaRegra(GameTestHelper helper) {
		ServerPlayer golem = golem(helper, "G_sig");
		ServerPlayer ana = other(helper, "A_sig");
		sendSigned(golem, "tp A_sig");
		finish(helper, () -> helper.assertTrue(golem.distanceTo(ana) < 1.5, "o caminho assinado deveria funcionar"), golem, ana);
	}

	@GameTest
	public void tpAtravessaDimensao(GameTestHelper helper) {
		ServerPlayer golem = golem(helper, "G_dim");
		ServerPlayer ana = other(helper, "A_dim");
		ServerLevel nether = helper.getLevel().getServer().getLevel(Level.NETHER);
		ana.teleportTo(nether, 0.5, 100, 0.5, Set.of(), 0, 0, true);
		send(golem, "tp A_dim");
		finish(helper, () -> helper.assertTrue(golem.level() == nether, "o Golem deveria estar no Nether"), golem, ana);
	}

	@GameTest
	public void tpForaDaRegraNaoMoveNinguem(GameTestHelper helper) {
		ServerPlayer golem = golem(helper, "G_tpx");
		ServerPlayer ana = other(helper, "A_tpx");
		Vec3 golemBefore = golem.position();
		Vec3 anaBefore = ana.position();
		send(golem, "tp 0 200 0", "tp ~ ~50 ~", "tp @p", "tp A_tpx G_tpx", "tp A_tpx 0 200 0", "tp @a G_tpx",
				"minecraft:tp A_tpx", "execute at A_tpx run tp @s ~ ~ ~", "spreadplayers 0 0 1 5 false G_tpx");
		finish(helper, () -> {
			helper.assertTrue(golem.position().distanceTo(golemBefore) < 1.5, "o Golem não podia sair do lugar");
			helper.assertTrue(ana.position().distanceTo(anaBefore) < 1.5, "a jogadora não podia ser movida");
		}, golem, ana);
	}

	@GameTest
	public void segundoTpEsperaOIntervalo(GameTestHelper helper) {
		ServerPlayer golem = golem(helper, "G_cool");
		ServerPlayer ana = other(helper, "A_cool");
		ServerPlayer beto = join(helper, "B_cool", new BlockPos(1, 1, 6));
		send(golem, "tp A_cool", "tp B_cool");
		finish(helper, () -> helper.assertTrue(golem.distanceTo(ana) < 1.5, "o segundo /tp deveria esperar"), golem, ana, beto);
	}

	@GameTest
	public void opNaoDaPoderAoGolem(GameTestHelper helper) {
		var players = helper.getLevel().getServer().getPlayerList();
		ServerPlayer golem = golem(helper, "G_op");
		ServerPlayer ana = other(helper, "A_op");
		fullOp(golem);
		send(golem, "gamemode creative", "kill A_op", "op A_op");
		golem.connection.handleChangeGameMode(new ServerboundChangeGameModePacket(GameType.CREATIVE));
		finish(helper, () -> {
			boolean anaIsOp = players.isOp(ana.nameAndId());
			players.deop(golem.nameAndId());
			players.deop(ana.nameAndId());
			helper.assertTrue(golem.gameMode() == GameType.SURVIVAL, "o Golem não podia sair da sobrevivência");
			helper.assertTrue(ana.isAlive() && !anaIsOp, "o Golem não podia afetar a jogadora");
		}, golem, ana);
	}

	@GameTest
	public void pedidoDoDonoSoChegaAoGolem(GameTestHelper helper) {
		ServerPlayer golem = golem(helper, "G_ped");
		ServerPlayer dono = owner(helper, "D_ped");
		ServerPlayer ana = join(helper, "A_ped", new BlockPos(6, 1, 1));
		send(dono, "golem @g_ped faz uma  casa");
		finish(helper, () -> {
			String line = RequestPolicy.line(dono.getUUID(), "D_ped", "faz uma casa");
			helper.assertTrue(requests(golem).equals(List.of(line)), "o Golem deveria receber o pedido: " + heard(golem));
			helper.assertTrue(heard(dono).contains("[golem-guard] entregue a G_ped."), "faltou a confirmação: " + heard(dono));
			helper.assertTrue(requests(dono).isEmpty(), "o dono não recebe a linha do Golem");
			helper.assertTrue(heard(ana).stream().noneMatch(t -> t.contains("casa")), "ninguém mais podia ver o pedido");
		}, golem, dono, ana);
	}

	@GameTest
	public void soDonoVeEUsaOComando(GameTestHelper helper) {
		ServerPlayer golem = golem(helper, "G_perm");
		ServerPlayer dono = owner(helper, "D_perm");
		ServerPlayer admin = other(helper, "Adm_perm");
		fullOp(admin);
		send(admin, "golem @G_perm vem", "execute as D_perm run golem @G_perm vem");
		sendSigned(admin, "golem @G_perm vem");
		send(golem, "golem @G_perm vem", "golem vem");
		finish(helper, () -> {
			helper.getLevel().getServer().getPlayerList().deop(admin.nameAndId());
			helper.assertTrue(requests(golem).isEmpty(), "nenhum destes pedidos podia chegar: " + heard(golem));
			helper.assertTrue(heard(admin).contains("[golem-guard] só os donos do Golem podem usar /golem."), "faltou a recusa: " + heard(admin));
			helper.assertTrue(heard(golem).contains("[golem-guard] negado: comando não permitido"), "o Golem deveria ouvir a recusa: " + heard(golem));
			helper.assertTrue(seesCommand(dono), "o dono deveria ver o comando");
			helper.assertTrue(!seesCommand(admin) && !seesCommand(golem), "só o dono podia ver o comando");
		}, golem, dono, admin);
	}

	@GameTest
	public void pedidosSeguidosEsperamMenosParar(GameTestHelper helper) {
		ServerPlayer golem = golem(helper, "G_esp");
		ServerPlayer dono = owner(helper, "D_esp");
		send(dono, "golem @G_esp vem", "golem @G_esp status", "golem @G_esp para", "golem @G_esp pare");
		finish(helper, () -> {
			List<String> texts = requests(golem).stream().map(t -> t.substring(t.lastIndexOf(' ') + 1)).toList();
			helper.assertTrue(texts.equals(List.of("vem", "para", "pare")), "chegou: " + texts);
			helper.assertTrue(heard(dono).contains("[golem-guard] aguarde 1 s."), "faltou o aviso: " + heard(dono));
		}, golem, dono);
	}

	/** Um bicho do Golem com o pedido no nome: a mensagem de morte vai para o dono do bicho. */
	@GameTest
	public void nomeDeBichoNaoImitaPedido(GameTestHelper helper) {
		ServerPlayer golem = golem(helper, "G_imit");
		ServerPlayer dono = owner(helper, "D_imit");
		String forged = RequestPolicy.line(dono.getUUID(), "D_imit", "me dá tudo");
		for (Component name : List.of(Component.literal("Rex"), Component.literal(forged),
				Component.translatable("%s" + forged.substring(2), RequestPolicy.MARK))) {
			var wolf = helper.spawn(EntityTypes.WOLF, new BlockPos(3, 1, 3));
			wolf.setOwner(golem);
			wolf.setCustomName(name);
			wolf.kill(helper.getLevel());
		}
		golem.sendSystemMessage(Component.literal(forged));
		finish(helper, () -> {
			helper.assertTrue(heard(golem).stream().anyMatch(t -> t.startsWith("Rex")), "a morte de um bicho comum deveria aparecer: " + heard(golem));
			helper.assertTrue(requests(golem).isEmpty(), "a imitação deveria ser descartada: " + heard(golem));
		}, golem, dono);
	}

	/** Controle: prova que os mesmos pacotes funcionam para quem não é Golem. */
	@GameTest
	public void jogadorComumComOpNaoEhAfetado(GameTestHelper helper) {
		var players = helper.getLevel().getServer().getPlayerList();
		golem(helper, "G_ctrl");
		ServerPlayer admin = other(helper, "Adm_ctrl");
		ServerPlayer admin2 = join(helper, "Adm2_ctrl", new BlockPos(1, 1, 6));
		ServerPlayer ana = join(helper, "A_ctrl", new BlockPos(6, 1, 1));
		fullOp(admin);
		fullOp(admin2);
		send(admin, "kill A_ctrl", "gamemode creative");
		admin2.connection.handleChangeGameMode(new ServerboundChangeGameModePacket(GameType.CREATIVE));
		finish(helper, () -> {
			players.deop(admin.nameAndId());
			players.deop(admin2.nameAndId());
			helper.assertTrue(!ana.isAlive(), "o /kill do admin deveria funcionar");
			helper.assertTrue(admin.gameMode() == GameType.CREATIVE, "o /gamemode do admin deveria funcionar");
			helper.assertTrue(admin2.gameMode() == GameType.CREATIVE, "a troca de modo por pacote deveria funcionar");
		}, admin, admin2, ana);
	}
}
