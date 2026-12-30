/**
 * As cenas que `cenas.ts` roda. Para acrescentar uma, ponha mais uma linha em `CENAS`:
 *   - uma função que devolve uma `CenaDoPalco`: parte de um ponto salvo, com o chefe e os Golems de verdade;
 *   - ou uma `CenaDeProva`: um `prova-*.ts` que aceita `--vaga N` e sai com 0 quando dá certo. As linhas com ✖ dizem o que falhou,
 *     e uma linha `MEDIDAS {…}` leva os números para a tabela.
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import type { Pos } from "@golem/corpo";
import { conferirNoServidor } from "./conferir-vila.ts";
import { TESTE } from "./jogo-de-teste.ts";
import { separarEscuros } from "./luz-da-cena.ts";
import { abrirMundo } from "./mundo-gravado.ts";
import { ate, DE_FERRO, DE_PEDRA, type Itens, type Palco, texto } from "./palco.ts";

/** Sem `porque`, passou. */
export interface Fim { porque?: string; linha?: string | undefined }
export type Medidas = Record<string, unknown>;
export interface CenaDoPalco {
	oque: string;
	ponto: string;
	/** Só os primeiros do ponto. */
	golems?: number;
	/** Hora do jogo em que ela começa: 0 amanhece, 12540 anoitece, 23460 clareia. */
	hora: number;
	/** Em segundos, depois de tudo ligado. */
	prazo: number;
	montar(p: Palco): Promise<void> | void;
	/** A cada segundo, mais ou menos. Devolver algo acaba a cena. */
	olhar(p: Palco): Promise<Fim | undefined> | Fim | undefined;
	/** Depois do fim, com o jogo ainda aberto. Pode reprovar o que parecia certo. */
	medir?(p: Palco): Promise<{ medidas: Medidas; fim?: Fim }>;
	/** Que linhas do diário explicam uma falha, da que mais diz à que menos diz. */
	culpa?: RegExp[];
}
export interface CenaDeProva { oque: string; prova: string; args?: string[]; prazo: number; golems?: number }

const ANOITECE = 12_540;
/** Um a uns quarenta blocos da vila e os outros longe, cada um para um lado, como num dia de serviço. */
const espalhar = (p: Palco, onde: readonly (readonly [number, number])[]) => p.nomes.forEach((n, i) => p.levar(n, p.vila.centro.x + onde[i]![0], p.vila.centro.z + onde[i]![1]));
const naPraca = (p: Palco) => p.nomes.forEach((n, i) => p.levar(n, p.vila.centro.x + i * 2 - 3, p.vila.centro.z));
/** Baús de pé com o que se diz, e os outros da equipe vazios. */
function encher(p: Palco, ...cheios: Itens[]): void {
	const baus = p.baus();
	if (baus.length < cheios.length) throw new Error(`a cena pede ${cheios.length} baús, e a vila tem lugar para ${baus.length}`);
	p.encher(baus.map((b, i) => [b, cheios[i] ?? {}]));
}

/** A noite inteira: quem deitou, quando, e se ela passou. */
function vigiarNoite() {
	const deitou: Record<string, number> = {};
	let escureceu: number | undefined, passou: number | undefined, fechou: number | undefined;
	return {
		async olhar(p: Palco): Promise<Fim | undefined> {
			const h = await p.hora(), dormitorio = p.vila.lotes.find((l) => l.dormitorio)!.id;
			if (fechou === undefined && p.lote(dormitorio).estado === "pronto") fechou = p.s;
			if (h >= ANOITECE && h < 23_460) escureceu ??= p.s;
			for (const n of p.nomes) if (deitou[n] === undefined && await p.deitado(n)) deitou[n] = p.s;
			if (escureceu === undefined || h >= 12_000) return undefined;
			passou = p.s;
			const fora = p.nomes.filter((n) => deitou[n] === undefined);
			return fora.length === 0 ? {} : { porque: `amanheceu sem ${fora.join(", ")} na cama` };
		},
		medidas: () => ({ "dormitório fechado": fechou, escureceu, deitou, "noite durou": passou !== undefined && escureceu !== undefined ? Math.round(passou - escureceu) : undefined }),
	};
}
const CULPA_DA_NOITE = [/\[chefe\] (?:a noite não vai passar|o mutirão da cama não deu certo)/, /de volta para a fila: dormir/, /não deu para pôr \w+_bed|falhou:.*(?:cama|dormir)/, /\[chefe\] /];

function noite(): CenaDoPalco {
	const vigia = vigiarNoite();
	return {
		oque: "anoitece com o dormitório de pé e as quatro camas no baú: todos dormem e ninguém morre", ponto: "vila-777", hora: 9_400, prazo: 420, culpa: CULPA_DA_NOITE,
		montar(p) {
			p.semServico();
			p.porCamas(false);
			encher(p, { white_bed: 4, cobblestone: 128, coal: 16 }, { oak_log: 128, cooked_beef: 32 });
			for (const n of p.nomes) p.vestir(n, { ...DE_PEDRA, cobblestone: 32 });
			espalhar(p, [[40, 0], [-90, 10], [30, 110], [0, -120]]);
		},
		olhar: (p) => vigia.olhar(p), medir: async () => ({ medidas: vigia.medidas() }),
	};
}

function abrigo(): CenaDoPalco {
	const vigia = vigiarNoite();
	return {
		oque: "o dormitório quase fechado e as camas prontas no baú: ele fecha a tempo, e todos dormem", ponto: "vila-777", hora: 8_000, prazo: 480, culpa: CULPA_DA_NOITE,
		montar(p) {
			p.semServico();
			p.porCamas(false);
			// Um canto do telhado, a porta e as tochas: é assim que ele fica quando a luz do primeiro dia acaba.
			const l = p.vila.lotes.find((x) => x.dormitorio)!;
			const falta = (b: Pos & { estado: string }) => /door|torch/.test(b.estado) || (b.y === 3 && b.x < 4 && b.z < 4);
			p.erguer([l], falta);
			l.estado = "fazendo";
			const total = l.projeto!.blocos.length;
			p.chefe.obras[l.id] = { certos: total - l.projeto!.blocos.filter(falta).length, total, limpo: true, comecou: Date.now() - 300_000 };
			delete p.chefe.vistorias?.[l.id];
			delete p.chefe.dormitorio;
			encher(p, { white_bed: 4, cobblestone: 128, coal: 16, stick: 16 }, { oak_log: 32, oak_slab: 32, oak_door: 1, oak_planks: 32, cooked_beef: 32 });
			for (const n of p.nomes) p.vestir(n, { ...DE_PEDRA, cobblestone: 32 });
			espalhar(p, [[8, 0], [-60, 10], [30, 80], [0, -90]]);
		},
		olhar: (p) => vigia.olhar(p), medir: async () => ({ medidas: vigia.medidas() }),
	};
}

/** A casa 4 da vila-777: casa de campo, 258 blocos, a uns 45 blocos dos baús. */
const CASA = 4;
/** O que ela gasta, do jeito que chega aos baús de verdade: quase tudo por fabricar. */
const DA_CASA: Itens[] = [{ oak_log: 192, stick: 16, white_bed: 1, glass_pane: 16 }, { cobblestone: 320, coal: 32 }, { dirt: 384 }];
function casa(comMaterial: boolean): CenaDoPalco {
	let comecou: number | undefined, pronta: number | undefined;
	const quem = new Set<string>();
	return {
		oque: `uma casa do começo ao fim, com ${comMaterial ? "o material nos baús" : "os baús vazios"}`, ponto: "vila-777", hora: 500, prazo: comMaterial ? 480 : 1_080,
		culpa: [/falhou|desisti|não consegui|já tentei/, /de volta para a fila: casa/, /ainda vai nesta obra|não deu para/, /^\[Golem\d?\] obra /],
		montar(p) {
			p.semServico();
			p.soLotes((l) => l.id === CASA || (l.estado === "pronto" && l.projeto !== undefined));
			p.porFazer(CASA);
			p.emDia();
			p.porCamas(true);
			encher(p, ...(comMaterial ? DA_CASA : []));
			for (const n of p.nomes) p.vestir(n, DE_FERRO, true);
			naPraca(p);
		},
		olhar(p) {
			for (const e of p.estado().entregas) if (e.tipo === "erguer" && e.lote === CASA) {
				comecou ??= p.s;
				quem.add(p.quem(e));
			}
			if (p.lote(CASA).estado !== "pronto") return undefined;
			pronta = p.s;
			return {};
		},
		async medir(p) {
			const ate = pronta ?? p.s, soma = (os: readonly string[], de: number) => {
				const r: Record<string, number> = {};
				for (const n of os) for (const [k, s] of Object.entries(p.tempoDe(n, de, ate))) r[k] = (r[k] ?? 0) + s;
				return Object.fromEntries(Object.entries(r).sort((a, b) => b[1] - a[1]));
			};
			const { lotes: [l] } = await conferirNoServidor(p.m, { ...p.vila, lotes: [p.lote(CASA)] });
			const medidas = { "começou a obra": comecou, pronta, quem: [...quem].join(", "), blocos: `${l!.certos}/${l!.total}`, "de quem ergueu (s)": soma([...quem], comecou ?? 0), "da equipe (s)": soma(p.nomes, 0), "por material": Object.fromEntries(Object.entries(p.materiais(ate)).map(([k, m]) => [k, `${m.s} s em ${m.idas} idas, ${m.baú} vezes no baú`])) };
			return { medidas, ...(pronta !== undefined && l!.certos < l!.total * 0.98 ? { fim: { porque: `o chefe a deu por pronta com ${l!.certos} de ${l!.total} blocos`, linha: p.culpa(/pronto: casa|está de pé/) } } : {}) };
		},
	};
}

function equipar(): CenaDoPalco {
	const vestiu: Record<string, number> = {};
	return {
		oque: "ferro nos baús vira armadura completa nos quatro", ponto: "vila-777", hora: 500, prazo: 420,
		culpa: [/falhou|não consegui|desisti|já tentei/, /ainda falta:/, /me equipar/],
		montar(p) {
			p.semServico();
			p.soLotes((l) => l.estado === "pronto" || l.id === CASA);
			p.porFazer(CASA);
			p.emDia();
			p.porCamas(true);
			// Cada um gasta 34: a armadura, as ferramentas, a espada e o escudo.
			encher(p, { iron_ingot: 160, coal: 32 }, { oak_log: 64, stick: 32, cooked_beef: 32 }, { cobblestone: 256 });
			for (const n of p.nomes) p.vestir(n, DE_PEDRA);
			naPraca(p);
		},
		async olhar(p) {
			for (const n of p.nomes) if (vestiu[n] === undefined && await p.armadura(n) === 4) vestiu[n] = p.s;
			return Object.keys(vestiu).length === p.nomes.length ? {} : undefined;
		},
		async medir(p) { return { medidas: { "armadura completa": vestiu, peças: Object.fromEntries(await Promise.all(p.nomes.map(async (n) => [n, await p.armadura(n)] as const))) } }; },
	};
}

/** As casas 1 e 7 da vila-777 já estão prontas, cada uma com a cama dela. A noite chega em quatro minutos e meio: o chefe só muda gente de dia. */
function mudanca(): CenaDoPalco {
	const mandado: Record<string, number> = {}, mudou: Record<string, number> = {}, deitou: Record<string, number> = {}, casaDe: Record<string, string> = {};
	let camas: { pe: Pos; casa: string }[] = [], escureceu: number | undefined;
	// O servidor diz o travesseiro de quem está deitado, e o pé ou o travesseiro de quem marcou.
	const casaEm = (p: Pos | undefined) => p && camas.find((c) => Math.abs(c.pe.x - p.x) + Math.abs(c.pe.z - p.z) <= 1 && c.pe.y === p.y)?.casa;
	return {
		oque: "casas prontas com cama e dois Golems no dormitório: cada um se muda para a dele e dorme lá na noite seguinte", ponto: "vila-777", golems: 2, hora: 7_000, prazo: 480,
		culpa: [/falhou:.*(?:cama|casa)|não deitou/, /me mudar para a minha casa|agora mora/, /dormir/],
		montar(p) {
			p.semServico();
			p.soLotes((l) => l.estado === "pronto" && l.projeto !== undefined);
			p.chefe.fase = "pronta";
			p.emDia();
			const casas = p.vila.lotes.filter((l) => l.tipo === "casa" && !l.dormitorio && l.pedido?.modelo !== "armazem");
			camas = casas.flatMap((l) => l.projeto!.blocos.filter((b) => /_bed\[.*part=foot/.test(b.estado)).map((b) => ({ pe: { x: l.origem!.x + b.x, y: l.origem!.y + b.y, z: l.origem!.z + b.z }, casa: `casa ${l.id}` })));
			if (camas.length < p.nomes.length) throw new Error(`só há ${camas.length} camas em casa pronta`);
			// A cama de cada casa, de pé mesmo que alguém a tenha levado antes de o ponto ser salvo.
			for (const l of casas) p.m.comando(...l.projeto!.blocos.filter((b) => /_bed\[/.test(b.estado)).map((b) => `setblock ${l.origem!.x + b.x} ${l.origem!.y + b.y} ${l.origem!.z + b.z} ${b.estado} strict`));
			p.porCamas(true);
			encher(p, { cooked_beef: 32, coal: 32 }, { oak_log: 64 });
			for (const n of p.nomes) p.vestir(n, DE_FERRO, true);
			naPraca(p);
		},
		async olhar(p) {
			for (const e of p.estado().entregas) if (/me mudar para a minha casa/.test(e.texto)) mandado[p.quem(e)] ??= p.s;
			const h = await p.hora();
			if (h >= ANOITECE && h < 23_460) escureceu ??= p.s;
			for (const n of p.nomes) {
				const mora = mudou[n] === undefined ? casaEm(await p.renasce(n)) : undefined;
				if (mora) {
					mudou[n] = p.s;
					casaDe[n] = mora;
				}
				const cama = await p.deitadoEm(n);
				if (!cama || deitou[n] !== undefined) continue;
				const casa = casaEm(cama);
				if (!casa) return { porque: `${n} dormiu fora da casa dele, na cama de ${texto(cama)}`, linha: p.culpa(new RegExp(`${n}\\] (?:marquei a cama|dormindo)`), /dormir/) };
				if (casaDe[n] && casa !== casaDe[n]) return { porque: `${n} mora na ${casaDe[n]} e dormiu na ${casa}` };
				deitou[n] = p.s;
			}
			const [a, b] = p.nomes.map((n) => casaDe[n]);
			if (a && a === b) return { porque: `os dois foram para a mesma casa, a ${a}, com outra vazia`, linha: p.culpa(/me mudar para a minha casa/) };
			if (escureceu === undefined || h >= 12_000) return undefined;
			const fora = p.nomes.filter((n) => deitou[n] === undefined);
			return fora.length === 0 ? {} : { porque: `amanheceu sem ${fora.join(", ")} na cama de casa` };
		},
		medir: async () => ({ medidas: { mandado, "cama marcada na casa": mudou, casa: casaDe, escureceu, "deitou em casa": deitou } }),
	};
}

/** Uma vez por bagunça: de tudo um pouco em cada baú. */
const BAGUNCA: Itens = { oak_log: 20, cobblestone: 90, dirt: 40, iron_ingot: 6, bread: 5, wheat_seeds: 12, bone: 4, stone_pickaxe: 1, sand: 18, string: 3, oak_sapling: 5, coal: 9 };
/** Além da área que se confere: a luz de fora entra. O chefe clareia 16 blocos em volta das obras. */
const FOLGA_DA_LUZ = 14, EM_VOLTA = 16;
/** A vila como o servidor acabou de gravar, pronta para a conta de luz do próprio projeto. */
async function lerVila(p: Palco) {
	p.m.comando("save-all flush");
	await esperar(6_000);
	const { areaDaVila, Cena } = p.codigo.construcao, area = areaDaVila(p.vila, EM_VOLTA), mundo = abrirMundo(join(TESTE, `servidor${p.vaga}`, "world"));
	const ys = p.vila.lotes.filter((l) => l.projeto).map((l) => [l.origem!.y, l.origem!.y + l.projeto!.tamanho.y]).flat();
	const min = { x: area.x - FOLGA_DA_LUZ, y: Math.min(...ys) - 6, z: area.z - FOLGA_DA_LUZ };
	const cena = new Cena(min, { x: area.largura + 2 * FOLGA_DA_LUZ, y: Math.max(...ys) + 24 - min.y, z: area.fundo + 2 * FOLGA_DA_LUZ });
	for (let i = 0; i < cena.celulas.length; i++) {
		const c = cena.posicao(i), e = mundo.estado(c);
		if (e !== undefined) cena.por(c, e);
	}
	return { area, mundo, cena };
}

/** Tudo de pé e claro desde ontem, menos duas tochas que caíram e uma escada que alguém deixou aberta. */
function ronda(): CenaDoPalco {
	let caidas: Pos[] = [], tampas: Pos[] = [], semJeito = 0, partes = 0, comecou = 0, durou: number | undefined;
	const conferidas = (p: Palco) => Object.values((p.estado() as unknown as { rondaDeLuz?: { partes: Record<string, { quando: number }> } }).rondaDeLuz?.partes ?? {}).filter((x) => x.quando > comecou).length;
	return {
		oque: "vila clara, sem duas tochas e com uma escada aberta no chão: a ronda de luz repõe e fecha", ponto: "vila-777", hora: 500, prazo: 600,
		culpa: [/falhou|não consegui|desisti/, /de volta para a fila: conferir a luz/, /luz: \d+ pontos/],
		async montar(p) {
			p.semServico();
			p.soLotes((l) => l.projeto !== undefined);
			p.erguer(p.vila.lotes.filter((l) => l.estado !== "pronto"));
			p.chefe.fase = "pronta";
			p.emDia();
			p.porCamas(true);
			for (const n of p.nomes) p.vestir(n, DE_FERRO, true);
			naPraca(p);
			const { planejarLuz, escurosEm } = p.codigo.construcao, { cena, area, mundo } = await lerVila(p);
			const plano = planejarLuz(cena, { area, poste: p.vila.madeira });
			semJeito = plano.semJeito.length;
			for (const b of plano.blocos) cena.por(b, b.estado);
			const escuros = () => escurosEm(cena, { area }).length;
			const claro = escuros();
			// A escada: num chão plano de grama, fora dos lotes, onde do terceiro degrau em diante a luz não chega.
			const livre = (x: number, z: number) => !p.vila.lotes.some((l) => x >= l.area.x - 5 && x < l.area.x + l.area.largura + 5 && z >= l.area.z - 5 && z < l.area.z + l.area.fundo + 5);
			const chaoEm = (x: number, z: number) => { for (let y = cena.min.y + cena.tam.y - 1; y > cena.min.y; y--) if (!/^(?:air|short_grass|tall_grass)/.test(mundo.estado({ x, y, z }) ?? "air")) return y; return -99; };
			const natural = (c: Pos) => /^(?:grass_block|dirt|stone|andesite|diorite|granite|coal_ore|iron_ore)/.test(mundo.estado(c) ?? "");
			let abrir: Pos[] = [];
			busca: for (let x = area.x + 4; x < area.x + area.largura - 12; x += 2) for (let z = area.z + 4; z < area.z + area.fundo - 4; z += 2) {
				const y = chaoEm(x, z), degraus = [0, 1, 2, 3, 4, 5];
				if (!degraus.every((d) => livre(x + d, z) && [-1, 0, 1].every((l) => chaoEm(x + d, z + l) === y && /^grass_block/.test(mundo.estado({ x: x + d, y, z: z + l }) ?? "")) && Array.from({ length: 8 }, (_, n) => ({ x: x + d, y: y - n, z })).every(natural))) continue;
				if (plano.blocos.some((b) => Math.abs(b.z - z) <= 1 && b.x >= x - 1 && b.x <= x + 6)) continue;
				const tira = degraus.flatMap((d) => [0, 1, 2].map((n) => ({ x: x + d, y: y - d + n, z }))).filter((c) => c.y <= y);
				for (const c of tira) cena.por(c, "air");
				if (escuros() > claro) {
					abrir = tira;
					tampas = [1, 2].map((d) => ({ x: x + d, y, z }));
					break busca;
				}
				for (const c of tira) cena.por(c, mundo.estado(c)!);
			}
			if (abrir.length === 0) throw new Error("não achei onde abrir a escada");
			for (const b of plano.blocos.filter((x) => x.estado === "torch")) {
				if (caidas.length === 2) break;
				if ([...caidas, ...tampas].some((c) => Math.hypot(c.x - b.x, c.z - b.z) < 30)) continue;
				const antes = escuros();
				cena.por(b, "air");
				if (escuros() > antes + 5) caidas.push({ x: b.x, y: b.y, z: b.z });
				else cena.por(b, b.estado);
			}
			if (caidas.length < 2) throw new Error("nenhuma tocha faz falta sozinha");
			p.m.comando(...plano.blocos.filter((b) => !caidas.some((c) => texto(c) === texto(b))).map((b) => `setblock ${texto(b)} ${b.estado}`), ...abrir.map((c) => `setblock ${texto(c)} air`));
			partes = Math.ceil(area.largura / 96) * Math.ceil(area.fundo / 96);
			const ontem = Date.now() - 25 * 60_000;
			comecou = Date.now();
			Object.assign(p.chefe, { escura: false, luz: { faltam: [], prontos: p.vila.lotes.length, vistos: Array.from({ length: partes }, (_, i) => i) }, rondaDeLuz: { vila: p.chefe.vila, partes: Object.fromEntries(Array.from({ length: partes }, (_, i) => [i, { quando: ontem }])) } });
			encher(p, { torch: 32, oak_fence: 16, dirt: 64, bread: 32 });
			console.log(`montada: ${partes} partes, tochas tiradas em ${caidas.map(texto).join(" e ")}, escada em ${texto(abrir[0]!)}, ${escuros()} pontos escuros`);
		},
		olhar(p) {
			if (conferidas(p) < partes) return undefined;
			durou = p.s;
			return {};
		},
		async medir(p) {
			const { cena, area, mundo } = await lerVila(p);
			const escuros = p.codigo.construcao.escurosEm(cena, { area }).filter((c) => mundo.luz(c) === 0), abertas = tampas.filter((c) => /^(?:air|cave_air)/.test(mundo.estado(c) ?? "air"));
			const medidas = { "partes conferidas": `${conferidas(p)} de ${partes}`, durou, "pontos escuros": escuros.length, "sem jeito no plano": semJeito, "tochas tiradas": caidas.map((c) => `${texto(c)}: ${mundo.estado(c)}`), "boca da escada": tampas.map((c) => `${texto(c)}: ${mundo.estado(c)}`) };
			const erros = [...(escuros.length > semJeito ? [`${escuros.length} pontos escuros, o primeiro em ${texto(escuros[0]!)}`] : []), ...(abertas.length > 0 ? [`a escada ficou aberta em ${texto(abertas[0]!)}`] : [])];
			return { medidas, ...(erros.length > 0 ? { fim: { porque: erros.join("; "), linha: p.culpa(/luz: \d+ pontos/) } } : {}) };
		},
	};
}

function vila(): CenaDoPalco {
	const quando: Record<string, number> = {};
	let plantacao: Palco["vila"]["lotes"][number], pes: Pos[] = [], semJeito = 0, baus: Pos[] = [], iguais: string | undefined, acesas: Pos[] = [];
	/** O mundo como a montagem o deixou, e o pedaço que a equipe tem de clarear. */
	let montada: InstanceType<Palco["codigo"]["construcao"]["Cena"]>, clareado = { x: 0, largura: 0 };
	/** A luz que o servidor calculou, no que ele acabou de gravar, com a conta do próprio projeto para dizer onde monstro nasce. */
	const medirLuz = async (p: Palco, faz: "planejar" | "conferir") => {
		const { planejarLuz, escurosEm } = p.codigo.construcao, { area, mundo, cena } = await lerVila(p);
		if (faz === "planejar") {
			montada = cena;
			return { ...planejarLuz(cena, { area, poste: p.vila.madeira }), abertosDepois: [], apagadas: [] };
		}
		const { daLuz, abertosDepois } = separarEscuros(escurosEm(cena, { area }).filter((c) => mundo.luz(c) === 0), montada, clareado);
		return { blocos: [], semJeito: daLuz, abertosDepois, apagadas: acesas.filter((c) => !/torch|lantern/.test(mundo.estado(c) ?? "")) };
	};
	return {
		oque: "vila pronta: trigo colhido e replantado, baús em ordem, nenhum ponto escuro, e nunca dois na mesma tarefa", ponto: "vila-777", hora: 500, prazo: 900,
		culpa: [/falhou|não consegui|desisti|já tentei/, /de volta para a fila: (?:cuidar|iluminar|esvaziar)/, /luz: \d+ pontos/],
		async montar(p) {
			p.semServico();
			p.soLotes((l) => l.projeto !== undefined);
			p.erguer(p.vila.lotes.filter((l) => l.estado !== "pronto"));
			p.chefe.fase = "pronta";
			p.emDia();
			p.porCamas(true);
			for (const n of p.nomes) p.vestir(n, DE_FERRO, true);
			naPraca(p);
			plantacao = p.vila.lotes.find((l) => l.tipo === "plantacao")!;
			// Só nas fileiras de trigo: as do meio ficam para outra semente, ou vazias.
			const { celulasDe, lavouraDe, temFileira } = p.codigo.lavoura, terra = lavouraDe({ ...plantacao, dimensao: p.vila.dimensao } as unknown as Parameters<typeof lavouraDe>[0]);
			pes = celulasDe(terra).filter((c) => temFileira(terra, c)).map((c) => ({ ...c, y: c.y + 1 }));
			p.m.comando("scoreboard players set pes cena 0", ...pes.flatMap((c) => [`execute if block ${c.x} ${c.y - 1} ${c.z} farmland run setblock ${texto(c)} wheat[age=7]`, `execute if block ${texto(c)} wheat run scoreboard players add pes cena 1`]));
			// Tudo claro, menos um trecho de uma casa e pouco: clarear a vila inteira leva meia hora, e a regra é a mesma.
			const plano = await medirLuz(p, "planejar"), escuro = p.vila.lotes.find((l) => l.id === CASA)!.area;
			semJeito = plano.semJeito.length;
			const a = p.codigo.construcao.areaDaVila(p.vila, EM_VOLTA), partes = Math.ceil(a.largura / 96), lado = Math.ceil(a.largura / partes);
			// O chefe manda clarear pedaço por pedaço: o trecho escuro fica inteiro dentro de um, sem encostar no vizinho.
			const parte = Math.floor((escuro.x - a.x) / lado), de = a.x + parte * lado, meio = Math.min(Math.max(escuro.x + escuro.largura / 2, de + 24), de + lado - 24);
			clareado = { x: de, largura: lado };
			const postas = plano.blocos.filter((b) => Math.abs(b.x - meio) > 14);
			acesas = postas.filter((b) => /torch|lantern/.test(b.estado));
			p.m.comando(...postas.map((b) => `setblock ${texto(b)} ${b.estado}`));
			Object.assign(p.chefe, { escura: true, luz: { faltam: [parte], prontos: p.vila.lotes.length, vistos: Array.from({ length: partes }, (_, i) => i) } });
			p.chefe.cuidados![plantacao.id] = 0;
			p.chefe.arrumou = 0;
			baus = p.baus();
			p.encher(baus.map((b, i) => [b, i < 5 ? BAGUNCA : i === 5 ? { torch: 64, oak_fence: 32, coal: 64, stick: 32 } : {}]), false);
			console.log(`montada: ${plano.blocos.filter((b) => b.estado === "torch").length} tochas no plano, ${plano.blocos.length - postas.length} blocos de luz por pôr, ${baus.length} baús, ${await p.conta("pes")} pés de trigo`);
		},
		olhar(p) {
			const e = p.estado(), agora = p.s;
			iguais ??= p.repetidas()[0];
			if (iguais) return { porque: `dois com a mesma tarefa: ${iguais}`, linha: p.culpa(/\[chefe\] .* fica com:/) };
			if ((e.cuidados?.[plantacao.id] ?? 0) > 0) quando.colheita ??= agora;
			if ((e.arrumou ?? 0) > 0) quando.baús ??= agora;
			if (e.luz?.faltam.length === 0) quando.luz ??= agora;
			return Object.keys(quando).length === 3 ? {} : undefined;
		},
		async medir(p) {
			p.m.comando(...["trigo", "maduro"].map((n) => `scoreboard players set ${n} cena 0`), ...pes.flatMap((c) => [`execute if block ${texto(c)} wheat run scoreboard players add trigo cena 1`, `execute if block ${texto(c)} wheat[age=7] run scoreboard players add maduro cena 1`]));
			const [havia, trigo, maduro] = [await p.conta("pes"), await p.conta("trigo"), await p.conta("maduro")];
			const tipos = (await Promise.all(baus.map((b) => p.noBau(b)))).map((itens) => new Set(itens.map(p.codigo.baus.tipoDoItem)).size);
			const misturados = tipos.filter((n) => n > 2).length, { semJeito: escuros, abertosDepois, apagadas } = await medirLuz(p, "conferir");
			const medidas = { ...quando, trigo: `${trigo} de ${havia} pés, ${maduro} maduros`, "baús misturados": `${misturados} de ${tipos.filter(Boolean).length}`, "pontos escuros": escuros.length, "sem jeito no plano": semJeito, ...(abertosDepois.length > 0 ? { "escuros em cova nova": abertosDepois.map(texto) } : {}), ...(apagadas.length > 0 ? { "tochas que sumiram": apagadas.map(texto) } : {}) };
			const erros = [
				...(trigo < havia * 0.9 || maduro > havia * 0.1 ? [[`o trigo ficou com ${trigo} de ${havia} pés, ${maduro} ainda por colher`, /colhi \d+ pés/] as const] : []),
				...(misturados > 0 ? [[`${misturados} baús com mais de dois tipos de coisa`, /arrumou os baús|arrumando o baú/] as const] : []),
				...(escuros.length > semJeito + 2 ? [[`${escuros.length} pontos escuros, o primeiro em ${texto(escuros[0]!)}`, /iluminad[ao], por|luz: \d+ pontos/] as const] : []),
			];
			return { medidas, ...(erros.length > 0 ? { fim: { porque: erros.map(([e]) => e).join("; "), linha: p.culpa(erros[0]![1]) } } : {}) };
		},
	};
}

export const CENAS: Record<string, (() => CenaDoPalco) | CenaDeProva> = {
	noite, abrigo, casa: () => casa(true), "casa-vazia": () => casa(false), vila, ronda, equipar, mudanca,
	// O mutirão sem os programas nem a IA, e com um creeper na porta. Fora do `--cenas todas`: a cena `noite` já o cobre com a equipe de verdade.
	mutirao: { oque: "o mutirão da cama com um creeper do lado de fora", prova: "prova-mutirao.ts", args: ["--noites", "1", "--cedo", "--creeper"], prazo: 900 },
	posto: { oque: "o checkpoint: um colega vem de /tp, e o primeiro volta à casa e retorna", prova: "prova-posto.ts", args: ["--cenas", "troca"], prazo: 900 },
	farms: { oque: "ovelhas e vacas criadas, e a lã, o couro e a carne nos baús", prova: "prova-farms.ts", prazo: 2_400 },
};
/** As que `--cenas todas` roda. */
export const DE_SEMPRE = ["noite", "abrigo", "casa", "casa-vazia", "vila", "equipar", "mudanca"];
export { ate };
