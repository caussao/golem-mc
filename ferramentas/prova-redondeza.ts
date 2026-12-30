/**
 * Prova do terreno em volta da vila, no jogo de verdade: o plano sai do relevo do mundo, um Golem ergue os lotes pedidos com
 * material dado pelo console, arma as camas no dormitório, e o servidor diz como ficou.
 *
 *   node ferramentas/prova-redondeza.ts --vaga 3 --semente 401 --so dormitorio
 *   node ferramentas/prova-redondeza.ts --vaga 3 --semente 321 --em 200,-40 --so dormitorio,praca,casa,rua,campo --minutos 90
 *   node ferramentas/prova-redondeza.ts --vaga 3 --semente 10 --em=-8,-8 --so praca,agua,casa,ruas      a casa mais colada na água, a de mais terra e a rua até elas
 *
 * Quem mede é o mundo gravado: paredes de terra e vãos de dois blocos ou mais encostados no que se construiu, caminho andável
 * da porta até a praça, camas armadas e pontos escuros.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { bausDoProjeto, Cena, chaoDoLote, colunaEm, escurosEm, idDe, type Lote, lugaresDasCamas, type Obra, planejarVila, type Vila, voltaDoLote } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { avancarObra, colocarCama, ContextoVivo, lerRelevo, guardarNoBau, prepararLuz, Reflexos, tenho } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { formaDe } from "../packages/construcao/src/blocos.ts";
import { ate, MundoDeTeste, TESTE } from "./jogo-de-teste.ts";
import { abrirMundo } from "./mundo-gravado.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: {
	vaga: { type: "string", default: "3" }, semente: { type: "string", default: "401" }, em: { type: "string" }, so: { type: "string", default: "dormitorio" }, minutos: { type: "string", default: "60" }, luz: { type: "boolean", default: false },
} });
const nome = `redondeza-${values.semente}`;
const pasta = join(TESTE, "redondeza");
await mkdir(pasta, { recursive: true });
const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
const m = await MundoDeTeste.abrir({ vaga: Number(values.vaga), semente: values.semente, diario: nome, jogadores: [], donos: [] });
const linha = (t: string) => { console.log(t); m.anotar(t); };
let falhas = 0;
const conferir = (oque: string, ok: boolean, detalhe: string) => { if (!ok) falhas++; linha(`${ok ? "✔" : "✖"} ${oque}: ${detalhe}`); };

async function gravado() {
	await m.perguntar("save-all flush", /Saved the game/);
	return abrirMundo(join(TESTE, `servidor${values.vaga}`, "world"));
}
async function fotografar(de: Pos, para: Pos, qual: string): Promise<void> {
	m.comando("time set noon", "weather clear", "gamemode spectator Golem", `tp Golem ${de.x} ${de.y} ${de.z} facing ${para.x} ${para.y} ${para.z}`);
	await esperar(5_000);
	await writeFile(join(pasta, `${nome}-${qual}.png`), await m.foto());
	m.comando("time set day");
}

/** O que o servidor gravou em volta do que ficou pronto. */
function medir(w: ReturnType<typeof abrirMundo>, vila: Vila, prontos: readonly Lote[], comLuz: boolean): void {
	const NADA = /^(air|cave_air|void_air)$|_leaves$|_log$|(short|tall)_grass$|fern$|flower|torch$|^snow$|bush$|litter$|vine|dandelion|poppy|tulip|daisy|bluet|orchid|allium|cornflower|lily|_sapling$|_fence$|_fence_gate$|petals|mushroom$|mushroom_block$|_stem$|^bee_nest$/;
	// Beiral e parede são da obra: aqui se mede só o chão.
	const daObra = new Set(prontos.flatMap((l) => l.projeto!.blocos.filter((b) => b.y > 0).map((b) => `${l.origem!.x + b.x},${l.origem!.y + b.y},${l.origem!.z + b.z}`)));
	const topo = (x: number, z: number, y: number) => { for (let i = y + 14; i > y - 14; i--) if (!daObra.has(`${x},${i},${z}`) && !NADA.test(idDe(w.estado({ x, y: i, z }) ?? "air"))) return i; return y - 14; };
	let [paredes, vaos, beiras] = [0, 0, 0];
	const erradas: string[] = [];
	const minhas = new Set(prontos.flatMap((l) => l.projeto!.blocos.filter((b) => b.y <= 2).map((b) => `${l.origem!.x + b.x},${l.origem!.z + b.z}`)));
	for (const l of prontos) for (const k of new Set(l.projeto!.blocos.filter((b) => b.y <= 2).map((b) => `${l.origem!.x + b.x},${l.origem!.z + b.z}`))) {
		const [x, z] = k.split(",").map(Number) as [number, number];
		const y = l.pisos?.[k] ?? l.origem!.y;
		for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
			if (minhas.has(`${x + dx},${z + dz}`)) continue;
			const h = topo(x + dx, z + dz, y);
			// Água encostada fica como está.
			if (/^(water|lava)$/.test(idDe(w.estado({ x: x + dx, y: h, z: z + dz }) ?? ""))) continue;
			beiras++;
			if (h - y >= 2) paredes++;
			else if (y - h >= 2) vaos++;
			else continue;
			erradas.push(`${l.nome} ${x + dx} ${h} ${z + dz}`);
		}
	}
	conferir("terreno em volta do que ficou pronto", paredes + vaos <= beiras * 0.02, `${paredes} paredes e ${vaos} vãos de 2 blocos ou mais em ${beiras} beiras${erradas.length ? `; ${erradas.slice(0, 8).join("; ")}` : ""}`);
	// A dois passos de cada casa, em toda a volta: no nível do piso, e cheio por baixo.
	const deLote = new Set(vila.lotes.filter((l) => l.projeto).flatMap((l) => l.projeto!.blocos.filter((b) => b.y <= 2).map((b) => `${l.origem!.x + b.x},${l.origem!.z + b.z}`)));
	for (const l of prontos.filter((o) => o.tipo === "casa")) {
		const pes = new Set(l.projeto!.blocos.filter((b) => b.y <= 2).map((b) => `${l.origem!.x + b.x},${l.origem!.z + b.z}`)), margem = new Map<string, number>();
		let [agua, ocos] = [0, 0];
		const cheio = (x: number, z: number, y: number) => { for (let i = 1; i <= 3; i++) if (/^(air|cave_air|void_air|water|lava)$/.test(idDe(w.estado({ x, y: y - i, z }) ?? "air"))) ocos++; };
		for (const k of pes) {
			const [x, z] = k.split(",").map(Number) as [number, number];
			cheio(x, z, l.origem!.y);
			for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
				const n = `${x + dx},${z + dz}`;
				if (deLote.has(n) || margem.has(n)) continue;
				const h = topo(x + dx, z + dz, l.origem!.y);
				if (/^(water|lava)$/.test(idDe(w.estado({ x: x + dx, y: h, z: z + dz }) ?? ""))) { agua++; margem.set(n, 0); continue; }
				margem.set(n, h - l.origem!.y);
				cheio(x + dx, z + dz, h);
			}
		}
		const hs = [...margem.values()], conta = (f: (h: number) => boolean) => hs.filter(f).length;
		const [plano, um, mais] = [conta((h) => h === 0) - agua, conta((h) => Math.abs(h) === 1), conta((h) => Math.abs(h) > 1)];
		conferir(`margem de dois blocos em volta de ${l.nome}`, mais === 0 && plano >= 0.9 * (hs.length - agua) && agua === 0 && ocos === 0, `${plano} no nível do piso, ${um} com um degrau, ${mais} com dois ou mais, ${agua} de água, em ${hs.length}; ${ocos} vazios nos três blocos de baixo${mais ? `; fora: ${[...margem].filter(([, h]) => Math.abs(h) > 1).slice(0, 8).map(([k, h]) => `${k} a ${h}`).join("; ")}` : ""}`);
	}
	const passa = (c: Pos) => ["nada", "porta", "portao"].includes(formaDe(w.estado(c) ?? "stone")) && !/water|lava/.test(w.estado(c) ?? "");
	const fica = (c: Pos) => passa(c) && passa({ ...c, y: c.y + 1 }) && !passa({ ...c, y: c.y - 1 }) && !["cerca"].includes(formaDe(w.estado({ ...c, y: c.y - 1 }) ?? "air"));
	const praca = { ...vila.centro, x: vila.centro.x + 1, y: topo(vila.centro.x + 1, vila.centro.z + 1, vila.centro.y) + 1, z: vila.centro.z + 1 };
	const visto = new Set([`${praca.x},${praca.y},${praca.z}`]), fila = [praca];
	for (const c of fila) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) for (const dy of [0, 1, -1]) {
		const n = { x: c.x + dx, y: c.y + dy, z: c.z + dz }, k = `${n.x},${n.y},${n.z}`;
		if (visto.has(k) || Math.abs(n.x - praca.x) > 90 || Math.abs(n.z - praca.z) > 90 || !fica(n) || (dy === 1 && !passa({ ...c, y: c.y + 2 }))) continue;
		visto.add(k);
		fila.push(n);
	}
	const portas = prontos.filter((l) => l.tipo !== "rua" && l.tipo !== "praca").map((l) => ({ l, p: { x: l.origem!.x + l.projeto!.entrada.x, z: l.origem!.z + l.projeto!.entrada.z } }));
	const ilhadas = portas.filter(({ l, p }) => ![-1, 0, 1, 2].some((d) => visto.has(`${p.x},${l.origem!.y + d},${p.z}`)));
	conferir("da praça a cada porta, andando, com degrau de um bloco no máximo", ilhadas.length === 0, `${portas.length - ilhadas.length} de ${portas.length}${ilhadas.length ? `; sem caminho: ${ilhadas.map(({ l }) => l.nome).join(", ")}` : ""}`);
	if (comLuz) {
		let escuros = 0;
		for (const l of prontos) {
			const a = { x: l.area.x - 4, z: l.area.z - 4, largura: l.area.largura + 8, fundo: l.area.fundo + 8 };
			const c = new Cena({ x: a.x - 14, y: l.y - 14, z: a.z - 14 }, { x: a.largura + 28, y: 44, z: a.fundo + 28 });
			for (let i = 0; i < c.celulas.length; i++) { const p = c.posicao(i), b = w.estado(p) ?? "air"; c.por(p, /torch|lantern/.test(b) ? "air" : b); }
			escuros += escurosEm(c, { area: a }).filter((p) => w.luz(p) === 0).length;
		}
		conferir("nenhum ponto escuro em volta do que ficou pronto, telhado incluído", escuros === 0, `${escuros} pontos com luz 0 no servidor`);
	}
}

try {
	await esperar(4_000);
	const [cx, cz] = (values.em ?? "0,0").split(",").map(Number) as [number, number];
	m.comando("gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "gamerule log_admin_commands false", "time set day", "kill @e[type=!player]", `forceload add ${cx} ${cz}`);
	// Onde o mapa ainda não carregou, o teleporte falha calado.
	if (!await ate(60, async () => {
		m.comando(`execute positioned ${cx} ~ ${cz} positioned over motion_blocking_no_leaves run tp Golem ~ ~1 ~`);
		await esperar(1_000);
		const q = await m.posicao("Golem");
		return Math.hypot(q.x - cx, q.z - cz) < 8;
	}, 1_000)) throw new Error(`não cheguei a ${cx} ${cz}`);
	m.comando("forceload remove all");
	await esperar(12_000);
	const memoria = new Memoria(":memory:");
	const ctx = new ContextoVivo({ corpo: m.corpo, memoria, jogo, registrar: (t) => m.anotar(t) });
	ctx.usarReflexo(new Reflexos(ctx).agir);
	const e = await m.corpo.estado();
	const centro = { x: Math.floor(e.x), y: Math.floor(e.y), z: Math.floor(e.z) };
	const relevo = await lerRelevo(ctx, centro, 72, 30, 24);
	await writeFile(join(pasta, `${nome}.json`), JSON.stringify({ centro, relevo }));
	linha(`olhei de ${centro.x} ${centro.y} ${centro.z}: ${relevo.colunas.filter((c) => c.ruim).length} de ${relevo.colunas.length} colunas não servem, ${relevo.colunas.filter((c) => c.agua).length} são água`);
	const planejar = (centro: Pos): Vila => planejarVila({
		centro, dimensao: e.dimensao, madeira: "oak", casas: ["cabana", "campo", "pedra", "cabana"].map((estilo) => ({ estilo: estilo as "cabana" })), uteis: [{ campo: "bosque" }, { modelo: "armazem" }],
	}, relevo);
	/** Colunas de água a três passos do lote. */
	const agua = ({ area: a }: Lote) => {
		let n = 0;
		for (let x = a.x - 3; x < a.x + a.largura + 3; x++) for (let z = a.z - 3; z < a.z + a.fundo + 3; z++) if (colunaEm(relevo, x, z)?.agua) n++;
		return n;
	};
	const molhada = (v: Vila) => Math.max(0, ...v.lotes.filter((l) => l.tipo === "casa" && !l.dormitorio).map(agua));
	let vila = planejar(centro);
	// Para a prova da água, o centro vizinho que deixa uma casa mais colada nela: é o caso difícil.
	if (values.so.split(",").includes("agua")) for (const dx of [-24, -12, 0, 12, 24]) for (const dz of [-24, -12, 0, 12, 24]) try {
		const outra = planejar({ x: centro.x + dx, y: centro.y, z: centro.z + dz });
		if (molhada(outra) > molhada(vila)) vila = outra;
	} catch { /* Ali não cabe vila. */ }
	await writeFile(join(pasta, `${nome}.json`), JSON.stringify({ vila, relevo }));
	const terra = (l: Lote) => voltaDoLote(vila, relevo, l).length + l.alicerce!.length;
	/** Trecho de rua por onde se passa da praça até a porta de algum dos já escolhidos. */
	const ateAlguem = (rua: Lote) => escolhidos.some((l) => {
		if (l.tipo === "praca" || l.tipo === "rua") return false;
		const u = vila.eixo === "x" ? l.origem!.x + l.projeto!.entrada.x - vila.centro.x : l.origem!.z + l.projeto!.entrada.z - vila.centro.z;
		const perto = rua.trecho!.reduce((a, b) => (Math.abs(a) < Math.abs(b) ? a : b));
		return Math.sign(perto) === Math.sign(u) && Math.abs(perto) <= Math.abs(u) + 1;
	});
	/** De cada tipo pedido, o lote em que o terreno mais atrapalha. */
	const escolhidos: Lote[] = [];
	for (const q of values.so.split(",")) {
		const serve = (l: Lote) => !escolhidos.includes(l) && (q === "tudo" || (q === "armazem" ? l.pedido?.modelo === "armazem" : q === "ruas" ? l.tipo === "rua" && ateAlguem(l) : q === "agua" ? l.tipo === "casa" && !l.dormitorio : q === "dormitorio" ? l.dormitorio === true : q === "campo" ? l.tipo === "plantacao" || l.tipo === "bosque" : q === "casa" ? l.tipo === "casa" && !l.dormitorio : l.tipo === q));
		const achados = vila.lotes.filter(serve).sort((a, b) => (q === "agua" ? agua(b) - agua(a) : terra(b) - terra(a)));
		escolhidos.push(...(q === "tudo" || q === "ruas" ? achados : achados.slice(0, 1)));
	}
	linha(`vila em ${vila.centro.x} ${vila.centro.y} ${vila.centro.z}, eixo ${vila.eixo}; a erguer: ${escolhidos.map((l) => `${l.nome} (tirar ${voltaDoLote(vila, relevo, l).length}, pôr ${l.alicerce!.length}, água perto ${agua(l)})`).join(", ")}`);
	const meio = (l: Lote): Pos => ({ x: l.area.x + l.area.largura / 2, y: l.y, z: l.area.z + l.area.fundo / 2 });
	/** Sempre do mesmo canto, para comparar o antes e o depois. */
	const retrato = async (l: Lote, quando: string) => {
		const c = meio(l), f = Math.max(l.area.largura, l.area.fundo);
		await fotografar({ x: c.x - f, y: c.y + f * 0.9 + 4, z: c.z - f }, c, `${l.id}-${l.nome.replace(/[^a-z0-9]+/gi, "-")}-${quando}`);
	};
	for (const l of escolhidos) await retrato(l, "antes");

	const fim = Date.now() + Number(values.minutos) * 60_000;
	const prontos: Lote[] = [];
	const erguer = async (o: Obra, texto: string): Promise<boolean> => {
		const comeco = Date.now();
		let r = "";
		try {
			while (r !== "pronto" && Date.now() < fim) r = await avancarObra(ctx, o, { salvar: () => {}, avancar: async (pedidos) => {
				const tem = await tenho(ctx), falta = pedidos.filter((q) => (tem.get(q.item) ?? 0) < q.quantidade);
				m.comando(...falta.map((q) => `give Golem ${q.item} ${q.quantidade - (tem.get(q.item) ?? 0)}`));
				if (falta.length > 0) await esperar(800);
				return falta.length === 0 ? "pronto" : "andou";
			} });
		} catch (x) { linha(`  ${texto}: ${(x as Error).message}`); }
		linha(`${texto}: ${r || "não acabou"}, ${o.certos}/${o.total} blocos em ${((Date.now() - comeco) / 1000).toFixed(0)} s`);
		return r === "pronto";
	};
	for (const l of escolhidos) {
		const c = meio(l);
		m.comando("clear Golem", "gamemode survival Golem", `execute positioned ${l.origem!.x + l.projeto!.entrada.x} ~ ${l.origem!.z + l.projeto!.entrada.z} positioned over motion_blocking_no_leaves run tp Golem ~ ~1 ~`, "effect give Golem saturation infinite 5", "effect give Golem haste infinite 2", ...["iron_pickaxe", "iron_axe", "iron_shovel", "cooked_beef 16", "dirt 64"].map((i) => `give Golem ${i}`));
		await esperar(5_000);
		const obra: Obra = { id: l.id + 1, dono: "", nomeDoDono: "", nome: l.nome, pedido: {}, fase: "erguendo", desenho: "estilo", perto: c, dimensao: vila.dimensao, projeto: l.projeto!, origem: l.origem!, alicerce: l.alicerce!, chao: chaoDoLote(vila, relevo, l), volta: voltaDoLote(vila, relevo, l) };
		l.estado = "fazendo";
		if (!await erguer(obra, l.nome)) { falhas++; continue; }
		l.estado = "pronto";
		prontos.push(l);
	}
	const abrigo = prontos.find((l) => l.dormitorio);
	if (abrigo) {
		const lugares = lugaresDasCamas(vila, relevo, 8);
		let armadas = 0;
		for (let i = 0; i < lugares.length; i++) {
			m.comando("clear Golem", "give Golem white_bed", `tp Golem ${vila.centro.x} ${vila.centro.y + 1} ${vila.centro.z}`);
			if (!prontos.some((l) => l.tipo === "praca")) m.comando(`execute positioned ${vila.centro.x} ~ ${vila.centro.z} positioned over motion_blocking_no_leaves run tp Golem ~ ~1 ~`);
			await esperar(2_500);
			try { await colocarCama(ctx, lugares); armadas++; } catch (x) { linha(`  cama ${i + 1}: ${(x as Error).message}`); }
		}
		const w = await gravado();
		const la = lugares.filter((p) => /_bed$|_bed\[(?!.*part=head)/.test(w.estado(p) ?? "") && /_bed\[.*part=head/.test(w.estado({ ...p, z: p.z - 1 }) ?? ""));
		conferir("camas no dormitório, uma viagem para cada, vindo da praça", la.length === lugares.length && la.length >= 4, `${la.length} de ${lugares.length} no mundo gravado (${armadas} idas)`);
		const { origem: o, projeto: p } = abrigo as Required<Lote>;
		const dentro = p.vazios.filter((v) => v.y === 1 && p.blocos.some((b) => b.y === 3 && b.x === v.x && b.z === v.z)).map((v) => ({ x: o.x + v.x, y: o.y + 1, z: o.z + v.z }));
		conferir("dormitório claro por dentro, pela luz do servidor", dentro.every((c) => w.luz(c) > 0), `luz mínima ${Math.min(...dentro.map((c) => w.luz(c)))} em ${dentro.length} células`);
		const baus = bausDoProjeto(p).map((b) => ({ x: o.x + b.x, y: o.y + b.y, z: o.z + b.z }));
		m.comando(`tp Golem ${vila.centro.x} ${vila.centro.y + 1} ${vila.centro.z}`, "clear Golem", "give Golem cobblestone 30");
		if (!prontos.some((l) => l.tipo === "praca")) m.comando(`execute positioned ${vila.centro.x} ~ ${vila.centro.z} positioned over motion_blocking_no_leaves run tp Golem ~ ~1 ~`);
		await esperar(2_500);
		let guardou = 0;
		for (const b of baus) try {
			await guardarNoBau(ctx, b, new Map([["cobblestone", 20 - 10 * baus.indexOf(b)]]), () => false);
			const dentroDele = await m.perguntar(`data get block ${b.x} ${b.y} ${b.z} Items`, /block data.*|no elements.*/);
			if (/count: 10\b/.test(dentroDele[0])) guardou++;
			else linha(`  baú em ${b.x} ${b.y} ${b.z}: ${dentroDele[0]}`);
		} catch (x) { linha(`  baú em ${b.x} ${b.y} ${b.z}: ${(x as Error).message}`); }
		conferir("baús do dormitório, com todas as camas armadas", baus.length === 2 && guardou === 2 && baus.every((b) => /chest\[/.test(w.estado(b) ?? "") || w.estado(b) === "chest"), `${baus.length} no mundo, guardou em ${guardou}`);
		const canto = dentro.reduce((a, b) => (b.x + b.z > a.x + a.z ? b : a)), outro = dentro.reduce((a, b) => (b.x + b.z < a.x + a.z ? b : a));
		await fotografar({ x: outro.x + 0.5, y: o.y + 1, z: outro.z + 0.5 }, { x: canto.x + 0.5, y: o.y + 1, z: canto.z + 0.5 }, "dormitorio-por-dentro");
	}
	if (values.luz) for (let volta = 0; volta < 4 && Date.now() < fim; volta++) {
		const xs = prontos.map((l) => l.area), x = Math.min(...xs.map((a) => a.x)) - 8, z = Math.min(...xs.map((a) => a.z)) - 8;
		const area = { x, z, largura: Math.min(96, Math.max(...xs.map((a) => a.x + a.largura)) + 8 - x), fundo: Math.min(96, Math.max(...xs.map((a) => a.z + a.fundo)) + 8 - z) };
		m.comando("gamemode survival Golem", `tp Golem ${vila.centro.x} ${vila.centro.y + 2} ${vila.centro.z}`, "give Golem stone_axe");
		await esperar(3_000);
		const luz = await prepararLuz(ctx, area, vila.centro.y, vila.madeira);
		linha(`luz, volta ${volta + 1}: ${luz.escuros} pontos escuros, ${luz.tochas} tochas, ${luz.semJeito} sem jeito`);
		if (!luz.obra) break;
		await erguer({ id: 900 + volta, dono: "", nomeDoDono: "", nome: "luz", pedido: { terreno: "luz" }, fase: "erguendo", desenho: "estilo", perto: vila.centro, dimensao: vila.dimensao, limpo: true, ...luz.obra }, `luz ${volta + 1}`);
	}

	medir(await gravado(), vila, prontos, values.luz);
	for (const l of prontos) await retrato(l, "depois");
	const c = vila.centro;
	await fotografar({ x: c.x - 40, y: c.y + 45, z: c.z - 40 }, c, "vila-depois");
	linha(`fotos em ${pasta}`);
} catch (x) {
	falhas++;
	linha(`✖ ${(x as Error).stack}`);
} finally {
	await m.fechar();
}
linha(falhas === 0 ? "tudo certo" : `${falhas} falhas`);
process.exit(falhas === 0 ? 0 : 1);
