package dev.golemmc.guard;

import com.mojang.authlib.GameProfile;
import io.netty.channel.embedded.EmbeddedChannel;
import java.time.Instant;
import java.util.BitSet;
import java.util.HashSet;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import net.fabricmc.fabric.api.gametest.v1.GameTest;
import net.minecraft.commands.arguments.ArgumentSignatures;
import net.minecraft.core.BlockPos;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.network.Connection;
import net.minecraft.network.chat.LastSeenMessages;
import net.minecraft.network.protocol.PacketFlow;
import net.minecraft.network.protocol.game.ServerboundChangeGameModePacket;
import net.minecraft.network.protocol.game.ServerboundChatCommandPacket;
import net.minecraft.network.protocol.game.ServerboundChatCommandSignedPacket;
import net.minecraft.network.protocol.game.ServerboundPlayerLoadedPacket;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.network.CommonListenerCookie;
import net.minecraft.server.permissions.LevelBasedPermissionSet;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.Level;
import net.minecraft.world.phys.Vec3;

/** Manda os mesmos pacotes que um cliente manda e confere o efeito no servidor. */
public class GolemGuardGameTest {
	private static final int WAIT = 5;
	private static final Set<UUID> GOLEMS = new HashSet<>();

	private static ServerPlayer join(GameTestHelper helper, String name, BlockPos at) {
		MinecraftServer server = helper.getLevel().getServer();
		GameProfile profile = new GameProfile(UUID.randomUUID(), name);
		CommonListenerCookie cookie = CommonListenerCookie.createInitial(profile, false);
		ServerPlayer player = new ServerPlayer(server, helper.getLevel(), profile, cookie.clientInformation());
		Connection connection = new Connection(PacketFlow.SERVERBOUND);
		new EmbeddedChannel(connection);
		server.getPlayerList().placeNewPlayer(connection, player, cookie);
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
		GolemGuard.configure(new GuardConfig(GOLEMS, 3600, 3600));
		return golem;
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
