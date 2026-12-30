import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.io.UncheckedIOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import net.minecraft.SharedConstants;
import net.minecraft.core.Holder;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.registries.Registries;
import net.minecraft.data.registries.VanillaRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.attribute.EnvironmentAttributes;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.MobCategory;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.LevelHeightAccessor;
import net.minecraft.world.level.biome.BiomeManager;
import net.minecraft.world.level.biome.MobSpawnSettings;
import net.minecraft.world.level.chunk.ChunkGenerator;
import net.minecraft.world.level.dimension.LevelStem;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.levelgen.NoiseBasedChunkGenerator;
import net.minecraft.world.level.levelgen.RandomState;
import net.minecraft.world.level.levelgen.presets.WorldPresets;
import net.minecraft.world.level.levelgen.structure.StructureSet;
import net.minecraft.world.level.levelgen.structure.placement.RandomSpreadStructurePlacement;

/**
 * Diz o bioma, a altura e as vilas de um pedaço do mundo a partir da semente, com o gerador do próprio jogo.
 * Não abre mundo, janela nem rede. Uso: java ... Atlas.java SEMENTE; na entrada, uma linha por pedido:
 * "dimensao x z passo lado passoDaAltura", em blocos. Na saída, a primeira linha são os biomas, e depois uma por pedido.
 */
public class Atlas {
	/** Acima de todo morro o clima só tem os biomas da superfície: os das cavernas pedem profundidade. */
	private static final int NO_CEU = 312;

	private static final class Mundo {
		final ChunkGenerator gerador;
		final RandomState acaso;
		final BiomeManager biomas;
		final LevelHeightAccessor alturas;

		Mundo(LevelStem tronco, HolderLookup.Provider dados, long semente) {
			gerador = tronco.generator();
			alturas = LevelHeightAccessor.create(tronco.type().value().minY(), tronco.type().value().height());
			acaso = RandomState.createForGenerator(dados.lookupOrThrow(Registries.NOISE), semente, gerador, alturas);
			biomas = new BiomeManager(gerador.getBiomeSource().createUncachedResolver(acaso), BiomeManager.obfuscateSeed(semente));
		}
	}

	private static String nome(Holder<?> h) {
		return h.unwrapKey().map(k -> k.identifier().getPath()).orElse("?");
	}

	public static void main(String[] args) {
		// O jogo troca as duas saídas pelo registro dele, que está calado.
		PrintStream erros = System.err;
		try {
			responder(args);
			System.exit(0);
		} catch (Throwable e) {
			e.printStackTrace(erros);
			erros.flush();
			Runtime.getRuntime().halt(1);
		}
	}

	private static void responder(String[] args) throws Exception {
		PrintStream saida = new PrintStream(new java.io.FileOutputStream(java.io.FileDescriptor.out), false, StandardCharsets.UTF_8);
		long semente = Long.parseLong(args[0]);
		SharedConstants.tryDetectVersion();
		Bootstrap.bootStrap();
		HolderLookup.Provider dados = VanillaRegistries.createWorldLookup();

		List<String> nomes = new ArrayList<>();
		Map<String, Integer> numeros = new HashMap<>();
		StringBuilder t = new StringBuilder("{\"biomas\":[");
		dados.lookupOrThrow(Registries.BIOME).listElements().forEach(b -> {
			numeros.put(nome(b), nomes.size());
			t.append(nomes.isEmpty() ? "" : ",").append("{\"nome\":\"").append(nome(b)).append("\",\"bichos\":{");
			nomes.add(nome(b));
			String[] virgula = {""};
			b.value().getAttributes().applyModifier(EnvironmentAttributes.NATURAL_MOB_SPAWNS, MobSpawnSettings.EMPTY).getMobsToSpawn(MobCategory.CREATURE).unwrap().forEach(p -> {
				t.append(virgula[0]).append('"').append(EntityType.getKey(p.value().type()).getPath()).append("\":").append(p.weight());
				virgula[0] = ",";
			});
			t.append("}}");
		});
		saida.println(t.append("]}"));
		saida.flush();

		Map<String, Mundo> mundos = new HashMap<>();
		var troncos = WorldPresets.createNormalWorldDimensions(dados).dimensions();
		BufferedReader entrada = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
		for (String linha; (linha = entrada.readLine()) != null; ) {
			String[] p = linha.trim().split(" ");
			if (p.length < 6) continue;
			Mundo m = mundos.computeIfAbsent(p[0], d -> troncos.entrySet().stream().filter(e -> e.getKey().identifier().getPath().equals(d)).findFirst()
				.map(e -> new Mundo(e.getValue(), dados, semente)).orElseThrow());
			int x0 = Integer.parseInt(p[1]), z0 = Integer.parseInt(p[2]), passo = Integer.parseInt(p[3]), lado = Integer.parseInt(p[4]), passoDaAltura = Integer.parseInt(p[5]);
			int n = lado / passo;
			byte[] biomas = new byte[n * n];
			for (int j = 0, i = 0; j < n; j++) for (int k = 0; k < n; k++) biomas[i++] = (byte) (int) numeros.get(nome(m.biomas.getBiome(x0 + k * passo, NO_CEU, z0 + j * passo)));
			int a = passoDaAltura > 0 && m.gerador instanceof NoiseBasedChunkGenerator && p[0].equals("overworld") ? lado / passoDaAltura : 0;
			ByteBuffer altas = ByteBuffer.allocate(a * a * 2);
			for (int j = 0; j < a; j++) for (int k = 0; k < a; k++) altas.putShort((short) chao(m, x0 + k * passoDaAltura, z0 + j * passoDaAltura));
			saida.println("{\"dimensao\":\"" + p[0] + "\",\"x\":" + x0 + ",\"z\":" + z0 + ",\"biomas\":\"" + Base64.getEncoder().encodeToString(biomas)
				+ "\",\"alturas\":\"" + Base64.getEncoder().encodeToString(altas.array()) + "\",\"vilas\":[" + vilas(m, dados, semente, x0, z0, lado) + "]}");
			saida.flush();
		}
	}

	/** O bloco livre em cima do chão, contando o fundo do mar como chão. */
	private static int chao(Mundo m, int x, int z) {
		return m.gerador.getFirstFreeHeight(x, z, Heightmap.Types.OCEAN_FLOOR_WG, m.alturas, m.acaso);
	}

	/**
	 * O sorteio diz o chunk em que uma vila pode nascer; ela nasce se o bioma dali for de vila. As etiquetas de bioma vêm
	 * do próprio jar: montadas em código, como aqui, elas ainda estão vazias.
	 */
	private static String vilas(Mundo m, HolderLookup.Provider dados, long semente, int x0, int z0, int lado) {
		StringBuilder t = new StringBuilder();
		StructureSet conjunto = dados.lookupOrThrow(Registries.STRUCTURE_SET).listElements().filter(s -> nome(s).equals("villages")).findFirst().orElseThrow().value();
		if (!(conjunto.placement() instanceof RandomSpreadStructurePlacement sorteio)) return "";
		Set<String> servem = new HashSet<>();
		conjunto.structures().forEach(e -> servem.addAll(etiqueta("has_structure/" + nome(e.structure()))));
		int vao = sorteio.spacing();
		for (int i = Math.floorDiv(x0 >> 4, vao); i * vao < (x0 + lado) >> 4; i++) for (int j = Math.floorDiv(z0 >> 4, vao); j * vao < (z0 + lado) >> 4; j++) {
			ChunkPos c = sorteio.getPotentialStructureChunk(semente, i * vao, j * vao);
			int x = c.getMinBlockX(), z = c.getMinBlockZ();
			if (x < x0 || x >= x0 + lado || z < z0 || z >= z0 + lado) continue;
			String bioma = nome(m.biomas.getBiome(x, NO_CEU, z));
			if (servem.contains(bioma)) t.append(t.isEmpty() ? "" : ",").append("[").append(x).append(",").append(z).append(",").append(chao(m, x, z)).append("]");
		}
		return t.toString();
	}

	private static Set<String> etiqueta(String qual) {
		Set<String> nomes = new HashSet<>();
		try (InputStream a = Bootstrap.class.getResourceAsStream("/data/minecraft/tags/worldgen/biome/" + qual + ".json")) {
			if (a == null) return nomes;
			for (JsonElement v : JsonParser.parseReader(new InputStreamReader(a, StandardCharsets.UTF_8)).getAsJsonObject().getAsJsonArray("values")) {
				String nome = v.getAsString();
				if (nome.startsWith("#")) nomes.addAll(etiqueta(nome.substring("#minecraft:".length())));
				else nomes.add(nome.substring(nome.indexOf(':') + 1));
			}
		} catch (IOException e) {
			throw new UncheckedIOException(e);
		}
		return nomes;
	}
}
