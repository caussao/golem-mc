/**
 * Prova da luz e do terreno plano, pedidos por frase em terreno natural de sobrevivência. As ferramentas e o
 * material são dados pelo console: o que se prova é o serviço, não a coleta.
 *
 *   npm run prova:terreno -- --vaga 3 --semente 5                    só a luz: "ilumina aqui"
 *   npm run prova:terreno -- --vaga 7 --semente 77 --casa cabana     aplaina, faz a casa ali e ilumina
 *
 * Quem mede é o servidor: a luz de cada bloco vem do mundo que ele gravou, e os monstros que nascem de noite no
 * mesmo lugar são contados antes e depois.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { type Caixa2, Cena, escurosEm, luzDeBloco, materiais, type Obra } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { Gerente } from "../apps/golem/src/gerente.ts";
import { ate, MundoDeTeste, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { abrirMundo } from "./mundo-gravado.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "3" }, semente: { type: "string", default: "5" }, casa: { type: "string" }, lado: { type: "string", default: "18" }, em: { type: "string" }, "sem-noite": { type: "boolean", default: false },
} });
const vaga = Number(values.vaga);
const nome = `terreno-${values.casa ? "casa" : "luz"}`;
const pasta = join(TESTE, "terreno");
await mkdir(pasta, { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const m = await MundoDeTeste.abrir({ vaga, semente: values.semente, diario: nome, jogadores: ["Ana"], donos: ["Ana"] });
let falhas = 0;
const linha = (t: string) => { console.log(t); m.anotar(t); };
const conferir = (oque: string, ok: boolean, detalhe = "") => { if (!ok) falhas++; linha(`${ok ? "✔" : "✖"} ${oque}${detalhe ? `: ${detalhe}` : ""}`); };

/** O mundo como está agora, no disco. */
async function gravado() {
	const salvou = m.perguntar("save-all flush", /Saved the game/);
	await salvou;
	return abrirMundo(join(TESTE, `servidor${vaga}`, "world"));
}
type Gravado = Awaited<ReturnType<typeof gravado>>;
const FOLHA_OU_AR = /air$|_leaves$|_log$|grass$|fern$|flower|torch$|snow$|bush$|litter$|vine|dandelion|poppy|tulip|daisy|bluet|orchid|allium|cornflower|lily/;
function altura(w: Gravado, x: number, z: number, y0: number): number {
	for (let y = y0 + 40; y > y0 - 40; y--) if (!FOLHA_OU_AR.test((w.estado({ x, y, z }) ?? "air").replace(/\[.*/, ""))) return y;
	return y0 - 40;
}
function cenaDe(w: Gravado, a: Caixa2, y0: number): Cena {
	const f = 14;
	const c = new Cena({ x: a.x - f, y: y0 - 24, z: a.z - f }, { x: a.largura + 2 * f, y: 64, z: a.fundo + 2 * f });
	for (let i = 0; i < c.celulas.length; i++) { const p = c.posicao(i); c.por(p, w.estado(p) ?? "air"); }
	return c;
}
/** Os pontos em que o servidor diz que a luz é 0, e em quantas células a nossa conta difere da dele. */
function medir(w: Gravado, a: Caixa2, y0: number) {
	const c = cenaDe(w, a, y0);
	const nossa = luzDeBloco(c);
	let diferentes = 0;
	let claros = 0;
	for (let i = 0; i < nossa.length; i++) {
		const p = c.posicao(i);
		if (p.x < a.x || p.z < a.z || p.x >= a.x + a.largura || p.z >= a.z + a.fundo || p.y < y0 - 10) continue;
		const l = w.luz(p);
		if (l > 0) claros++;
		if (l !== nossa[i]) diferentes++;
	}
	// Chão a céu aberto sem luz pela nossa conta; e os mesmos pontos, sem nenhuma tocha, na luz do servidor.
	const semTocha = cenaDe({ ...w, estado: (p) => (/torch|lantern/.test(w.estado(p) ?? "") ? "air" : w.estado(p)) }, a, y0);
	const chao = escurosEm(semTocha, { area: a });
	return { chao: chao.length, escuros: chao.filter((p) => w.luz(p) === 0), diferentes, claros };
}

const MONSTROS = ["zombie", "zombie_villager", "skeleton", "creeper", "spider", "enderman", "witch"];
/** De noite, com o Golem longe o bastante para nascerem ali: quantos aparecem na superfície da área, dentro e em volta. */
async function noite(a: Caixa2, y0: number, segundos = 60): Promise<{ dentro: number; volta: number }> {
	const w = await gravado();
	const meio = { x: a.x + a.largura / 2, z: a.z + a.fundo / 2 };
	const antes = await m.posicao("Golem");
	// Monstro não nasce a menos de 24 blocos de um jogador nem a mais de 128. O vidro segura os dois no alto.
	const la = `${Math.floor(meio.x + 26 + Math.hypot(a.largura, a.fundo) / 2)} ${y0 + 25} ${Math.floor(meio.z)}`;
	const ana = await m.posicao("Ana");
	m.comando("time set midnight", `forceload add ${a.x - 24} ${a.z - 24} ${a.x + a.largura + 24} ${a.z + a.fundo + 24}`, "gamemode creative Golem", `execute positioned ${la} run fill ~-1 ~-1 ~-1 ~1 ~-1 ~1 glass`, `tp Golem ${la}`, `tp Ana ${la}`);
	// A menos de 24 blocos do ponto de nascimento do mundo também não nasce monstro: ele vai para longe.
	m.comando(`setworldspawn ${Math.floor(meio.x) + 400} 100 ${Math.floor(meio.z)}`);
	await esperar(3_000);
	m.comando("gamerule spawn_mobs true");
	const vistos: Pos[] = [];
	const parar = m.ouvir((l) => {
		const r = /has the following entity data: \[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/.exec(l);
		if (r && !/Golem|Ana/.test(l)) vistos.push({ x: Math.floor(Number(r[1])), y: Math.round(Number(r[2])), z: Math.floor(Number(r[3])) });
	});
	const F = 24;
	for (let i = 0; i < segundos; i++) {
		for (const t of MONSTROS) m.comando(`execute as @e[type=${t},x=${a.x - F},y=${y0 - 30},z=${a.z - F},dx=${a.largura + 2 * F},dy=70,dz=${a.fundo + 2 * F}] run data get entity @s Pos`);
		// Nenhum vive o bastante para andar de fora para dentro.
		for (const t of MONSTROS) m.comando(`kill @e[type=${t}]`);
		await esperar(1_000);
	}
	parar();
	m.comando("time set day", "gamerule spawn_mobs false", `execute positioned ${la} run fill ~-1 ~-1 ~-1 ~1 ~-1 ~1 air`, "forceload remove all", `tp Ana ${ana.x} ${ana.y} ${ana.z}`, `tp Golem ${antes.x} ${antes.y} ${antes.z}`, "gamemode survival Golem");
	const naTerra = vistos.filter((p) => p.y > altura(w, p.x, p.z, y0) - 5);
	const dentro = naTerra.filter((p) => p.x >= a.x && p.z >= a.z && p.x < a.x + a.largura && p.z < a.z + a.fundo);
	for (const p of dentro.slice(0, 10)) m.anotar(`   monstro em ${p.x} ${p.y} ${p.z}, luz ${w.luz(p)}`);
	return { dentro: dentro.length, volta: naTerra.length - dentro.length };
}
async function fotografar(a: Caixa2, y0: number, qual: string, hora: string): Promise<void> {
	const meio = { x: a.x + a.largura / 2, z: a.z + a.fundo / 2 };
	const volta = await m.posicao("Golem");
	m.comando(`time set ${hora}`, "weather clear", "gamemode spectator Golem", `tp Golem ${meio.x - a.largura * 0.7} ${y0 + 20} ${meio.z - a.fundo * 0.7} facing ${meio.x} ${y0} ${meio.z}`);
	await esperar(4_000);
	await writeFile(join(pasta, `${nome}-${qual}.png`), await m.foto());
	m.comando("time set day", `tp Golem ${volta.x} ${volta.y} ${volta.z}`, "gamemode survival Golem");
	await esperar(1_000);
}

try {
	await esperar(4_000);
	if (values.em) m.comando(`execute positioned ${values.em.replace(",", " ~ ")} positioned over motion_blocking_no_leaves run tp Golem ~ ~1 ~`);
	await esperar(values.em ? 4_000 : 0);
	m.comando("clear Golem", "execute at Golem positioned ~3 ~ ~ positioned over motion_blocking_no_leaves run tp Ana ~ ~ ~", "gamerule spawn_mobs false", "gamerule advance_time false", "time set day", "kill @e[type=!player]");
	for (const item of ["iron_pickaxe", "iron_axe", "iron_shovel", "iron_shovel", "iron_sword", "cooked_beef 64", "torch 192"]) m.comando(`give Golem ${item}`);
	await esperar(2_000);
	const ana = await m.posicao("Ana");
	const y0 = Math.floor(ana.y);
	const memoria = new Memoria(":memory:");
	const gerente = new Gerente({ corpo: m.corpo, memoria, jogo, donos: [{ nome: "Ana", uuid: uuidOffline("Ana") }], modo: "ajudante", registrar: (t) => m.anotar(t) });
	let disse: string[] = [];
	gerente.avisos((a) => { if (a.tipo === "fala") { linha(`  ele: ${a.texto}`); disse.push(a.texto); } });
	type Guardada = Obra & { area?: Caixa2 };
	const obras = (): Guardada[] => (memoria.guardado<{ ids: number[] }>("obras")?.ids ?? []).map((id) => ({ ...memoria.guardado<Guardada>(`obra:${id}`)!, ...(memoria.guardado<Partial<Guardada>>(`obra:${id}:desenho`) ?? {}) }));
	/** Pede, espera ficar pronto e devolve o serviço. */
	const pedir = async (frase: string, minutos: number): Promise<Guardada | undefined> => {
		const comeco = Date.now();
		const ja = new Set(obras().map((o) => o.id));
		disse = [];
		linha(`Ana: ${frase}`);
		m.jogador("Ana").falar(`@golem ${frase}`);
		const nova = () => obras().find((o) => !ja.has(o.id));
		let deu = false;
		await ate(minutos * 60, () => {
			const o = nova();
			if (!deu && o?.projeto && !o.pedido.terreno && o.origem) {
				deu = true;
				for (const [item, n] of materiais(o.projeto.blocos)) m.comando(`give Golem ${item} ${n}`);
			}
			return o?.fase === "pronta" || disse.some((d) => /desisti|não consegui|não entendi|não dá|já há/i.test(d));
		}, 1_000);
		const o = nova();
		conferir(frase, o?.fase === "pronta", `${o?.fase ?? "nem começou"} em ${((Date.now() - comeco) / 1000).toFixed(0)} s, ${o?.certos ?? 0} de ${o?.total ?? 0}`);
		return o?.fase === "pronta" ? o : undefined;
	};
	const rodando = gerente.rodar();
	await esperar(3_000);
	const lado = Number(values.lado);
	const areaPrevista: Caixa2 = { x: Math.floor(ana.x) - 16, z: Math.floor(ana.z) - 16, largura: 33, fundo: 33 };

	if (values.casa) {
		const w0 = await gravado();
		const hs = (w: Gravado, a: Caixa2) => Array.from({ length: a.largura * a.fundo }, (_, i) => altura(w, a.x + i % a.largura, a.z + Math.floor(i / a.largura), y0));
		const plano = await pedir(`aplaina ${lado} por ${lado} aqui`, 25);
		if (plano?.area) {
			const a = plano.area;
			const antes = hs(w0, a);
			const w = await gravado();
			const depois = hs(w, a);
			const nivel = plano.origem!.y - 1;
			const certo = depois.filter((h) => h === depois.toSorted((p, q) => p - q)[depois.length >> 1]).length;
			conferir("o chão ficou plano", certo === depois.length, `${certo} de ${depois.length} colunas na mesma altura (${nivel}); antes ia de ${Math.min(...antes)} a ${Math.max(...antes)}`);
			let degraus = 0;
			for (let k = -1; k <= a.largura; k++) for (const [x, z, dx, dz] of [[a.x + k, a.z - 1, 0, 1], [a.x + k, a.z + a.fundo, 0, -1], [a.x - 1, a.z + k, 1, 0], [a.x + a.largura, a.z + k, -1, 0]] as const) if (Math.abs(altura(w, x, z, y0) - altura(w, x + dx, z + dz, y0)) > 1) degraus++;
			linha(`  na borda, ${degraus} de ${4 * (a.largura + 2)} passagens têm mais de 1 bloco de altura`);
			await fotografar(a, y0, "plano", "noon");
			const casa = await pedir(`faz uma ${values.casa} pequena aqui`, 20);
			if (casa?.origem) {
				const { origem: o, projeto: p } = casa;
				conferir("a casa ficou em cima do pedaço aplainado", o.x >= a.x - 1 && o.z >= a.z - 1 && o.x + p!.tamanho.x <= a.x + a.largura + 1 && o.z + p!.tamanho.z <= a.z + a.fundo + 1);
			}
		}
	}
	const antes = values["sem-noite"] ? undefined : await noite(areaPrevista, y0);
	if (antes) linha(`  noite antes da luz, em 60 s: ${antes.dentro} monstros nasceram na área, ${antes.volta} em volta`);
	const luz = await pedir("ilumina aqui pra não nascer mob", 20);
	if (luz?.area) {
		const a = luz.area;
		const r = medir(await gravado(), a, y0);
		conferir("nenhum ponto escuro na superfície, pela luz do servidor", r.escuros.length === 0, `${r.escuros.length} de ${r.chao} pontos em que monstro nasceria, em ${a.largura} por ${a.fundo}`);
		for (const p of r.escuros.slice(0, 10)) m.anotar(`   escuro em ${p.x} ${p.y} ${p.z}`);
		conferir("a conta da luz é a mesma do servidor", r.claros > 0 && r.diferentes <= r.claros * 0.01, `${r.diferentes} diferenças em ${r.claros} blocos com luz`);
		await fotografar(a, y0, "luz", "midnight");
		if (!values["sem-noite"]) {
			const d = await noite(a, y0);
			conferir("de noite não nasce monstro na área", d.dentro === 0 && d.volta > 0, `${d.dentro} na área e ${d.volta} em volta, em 60 s`);
		}
	}
	await gerente.encerrar();
	await rodando;
	memoria.fechar();
} catch (e) {
	falhas++;
	linha(`ERRO ${(e as Error).message}`);
	m.anotar(String((e as Error).stack));
} finally {
	await m.fechar();
}
console.log(falhas === 0 ? "tudo certo" : `${falhas} falhas`);
process.exit(falhas === 0 ? 0 : 1);
