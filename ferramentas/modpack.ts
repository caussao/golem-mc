/**
 * O modpack de otimização do jogo do Golem: Fabulously Optimized (https://modrinth.com/modpack/fabulously-optimized), que
 * troca a renderização do Minecraft. A lista fixa está em `modpack.json`; os mods vêm do Modrinth, conferidos, e nunca são versionados.
 *
 * Ficam de fora os que atrapalham um jogo que ninguém joga: o aviso de travamento (abre janela), o controle de videogame,
 * a busca de capas na internet, os créditos do menu e o que baixa os quadros quando a janela não está à vista.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RAIZ } from "./servidor.ts";

interface Mod {
	arquivo: string;
	url: string;
	sha512: string;
}

export const MODPACK = JSON.parse(readFileSync(join(import.meta.dirname, "modpack.json"), "utf8")) as { nome: string; minecraft: string; mods: Mod[] };

/**
 * O Sodium abre uma linha de trabalho por núcleo para montar o mundo, e aqui são vários jogos pequenos. Com uma só, em três
 * pares de jogos, a memória caiu 24% e os quadros não mudaram. Mesmo assim o pacote pesa mais que o jogo sem ele.
 */
const SODIUM = JSON.stringify({
	quality: { hidden_fluid_culling: true, improved_fluid_shaping: false, use_closest_point_entity_sort: false, pixel_filtering_mode: "NEAREST" },
	performance: {
		chunk_builder_threads: 1, chunk_build_defer_mode: "ALWAYS", animate_only_visible_textures: true, use_entity_culling: true, use_fog_occlusion: true,
		use_spherical_render_fog: false, use_block_face_culling: true, use_no_error_g_l_context: true, quad_splitting_mode: "SAFE",
	},
	advanced: { enable_memory_tracing: false },
	debug: { terrain_sorting_enabled: true },
	notifications: { has_cleared_donation_button: true, has_seen_donation_prompt: true, has_edited_fullscreen_option: true },
});

/** O que o pacote já traz ajustado e importa aqui. */
const CONFIG: Readonly<Record<string, string>> = {
	"iris.properties": "disableUpdateMessage=true\nenableShaders=false\n",
	"modernfix-mixins.properties": "mixin.feature.branding=false\nmixin.feature.measure_time=false\nmixin.feature.snapshot_easter_egg=false\n",
	"debugify.json": JSON.stringify({ opt_out_updater: true, gameplay_fixes_in_multiplayer: false, default_disabled: true }),
};

const confere = (dados: Buffer, mod: Mod) => createHash("sha512").update(dados).digest("hex") === mod.sha512;
/** Vários jogos abrindo juntos esperam o mesmo download. */
const baixando = new Map<string, Promise<string>>();

async function baixar(mod: Mod, guardados: string): Promise<string> {
	const guardado = join(guardados, mod.arquivo);
	if (existsSync(guardado) && confere(await readFile(guardado), mod)) return guardado;
	const r = await fetch(mod.url);
	if (!r.ok) throw new Error(`não deu para baixar ${mod.arquivo} (${r.status})`);
	const dados = Buffer.from(await r.arrayBuffer());
	if (!confere(dados, mod)) throw new Error(`${mod.arquivo} veio corrompido`);
	await mkdir(guardados, { recursive: true });
	// Só ganha o nome final quando está inteiro: outro programa pode estar lendo a mesma pasta.
	const parcial = `${guardado}.${process.pid}`;
	await writeFile(parcial, dados);
	await rename(parcial, guardado);
	return guardado;
}

/** Põe o modpack na pasta de um jogo fechado. Não toca nos mods que não são dele. */
export async function porModpack(pasta: string, guardados = join(RAIZ, "run", "mods-baixados")): Promise<void> {
	await mkdir(join(pasta, "mods"), { recursive: true });
	await mkdir(join(pasta, "config"), { recursive: true });
	// Espera todos, mesmo se um falhar: quem chamou pode apagar tudo sem que outro ainda esteja chegando.
	const feitos = await Promise.allSettled(MODPACK.mods.map(async (mod) => {
		const destino = join(pasta, "mods", mod.arquivo);
		if (existsSync(destino)) return;
		let vindo = baixando.get(mod.arquivo);
		if (!vindo) {
			vindo = baixar(mod, guardados).finally(() => baixando.delete(mod.arquivo));
			baixando.set(mod.arquivo, vindo);
		}
		await copyFile(await vindo, destino);
	}));
	const falha = feitos.find((r) => r.status === "rejected");
	if (falha) throw falha.reason;
	// Sempre de novo: ao abrir, o Sodium cria o arquivo dele com o padrão, que gasta mais.
	await writeFile(join(pasta, "config", "sodium-options.json"), SODIUM);
	await Promise.all(Object.entries(CONFIG).filter(([nome]) => !existsSync(join(pasta, "config", nome))).map(([nome, texto]) => writeFile(join(pasta, "config", nome), texto)));
}

/** Volta ao jogo sem o modpack. */
export async function tirarModpack(pasta: string): Promise<void> {
	await Promise.all(MODPACK.mods.map((mod) => rm(join(pasta, "mods", mod.arquivo), { force: true })));
}
