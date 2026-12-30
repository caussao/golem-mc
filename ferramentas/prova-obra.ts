/**
 * Só o canteiro, no jogo de verdade: escolher terreno, pôr cada bloco, usar e tirar andaime, conferir.
 * O material é dado pelo console; conseguir material é assunto da `prova-casas.ts`.
 *
 *   node ferramentas/prova-obra.ts --vaga 1 --semente plano --so cabana:pequena,pedra:media:spruce
 *   node ferramentas/prova-obra.ts --so chale,celeiro::spruce+oak     as casas rústicas prontas, com uma ou mais madeiras
 *   node ferramentas/prova-obra.ts --caso fuga     levado para longe, e fugindo de creepers, no meio da obra
 *   node ferramentas/prova-obra.ts --so pastor --escudo       com escudo na outra mão, como quem já se equipou
 *   node ferramentas/prova-obra.ts --caso porteira --vezes 40 entra e sai de um cercado com vacas e de uma plantação
 *   node ferramentas/prova-obra.ts --caso luz --semente 77    põe tochas em postes num terreno torto, com poços fundos no meio
 *   node ferramentas/prova-obra.ts --caso cama     à noite, sem armadura, só falta a cama
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { acabar, completar, projetoDoCampo, type Estilo, gerar, materiais, MODELOS, type Obra, plantaDoEstilo, type Projeto, type Tamanho, TODO_LUXO, validar } from "@golem/construcao";
import { avancarObra, cercado, cercaDe, conferirObra, lembrarCerca, passarPorteira, prepararLuz, ContextoVivo, escolherTerreno, Reflexos, tenho } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { cabana } from "../packages/habilidades/test/cabana.ts";
import { MundoDeTeste } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "1" }, semente: { type: "string", default: "plano" }, so: { type: "string", default: "cabana:pequena" }, escudo: { type: "boolean", default: false }, vezes: { type: "string", default: "40" }, monstros: { type: "boolean", default: false }, caso: { type: "string" } } });
const plano = values.semente === "plano";
const nome = `obra-${values.vaga}`;
// Da vaga 10 em diante o jogo de teste entra com o nome da equipe.
const eu = Number(values.vaga) < 10 ? "Golem" : `Golem${Number(values.vaga) - 9}`;
const m = await MundoDeTeste.abrir({
	vaga: Number(values.vaga), golems: [eu], semente: values.semente, jogadores: [], donos: [], diario: nome,
	...(plano ? { propriedades: { "level-type": "minecraft\\:flat", "generate-structures": "false" } } : {}),
});
let ruins = 0;
try {
	m.comando(...(values.monstros ? [] : ["gamerule spawn_mobs false", "gamerule advance_time false", "time set day", "kill @e[type=!player]"]));
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const registrar = (t: string) => m.anotar(t);
	const memoria = new Memoria(":memory:");
	let casos = 0;
	if (values.caso === "porteira") for (const campo of ["cercado", "plantacao"] as const) {
		const ctx = new ContextoVivo({ corpo: m.corpo, memoria, jogo, registrar });
		m.comando(`tp ${eu} ${campo === "cercado" ? 0 : 100} -60 0`);
		await esperar(4_000);
		const p = await m.corpo.estado();
		const pedido = { campo, tamanho: "pequena" as const };
		// A porteira para cada um dos quatro lados daria quatro projetos; espelhar o rumo de chegada basta.
		const obra: Obra = { id: 900, dono: "", nomeDoDono: "", nome: campo, pedido, fase: "pronta", desenho: "estilo", perto: p, dimensao: p.dimensao, projeto: projetoDoCampo(pedido), origem: { x: Math.floor(p.x) + 14, y: -61, z: Math.floor(p.z) } };
		const { origem: o, projeto } = obra as Required<Obra>;
		m.comando(...projeto.blocos.map((b) => `setblock ${o.x + b.x} ${o.y + b.y} ${o.z + b.z} ${b.estado}`));
		const cerca = cercaDe(obra);
		lembrarCerca(ctx, cerca);
		const meio = { x: (cerca.min.x + cerca.max.x) / 2, z: (cerca.min.z + cerca.max.z) / 2 };
		if (campo === "cercado") m.comando(...[0, 1, 2].map((i) => `summon cow ${meio.x + i} -60 ${meio.z}`));
		await esperar(2_000);
		const conta = { entrar: 0, sair: 0 };
		const erros: string[] = [];
		const comecou = Date.now();
		const vezes = Number(values.vezes);
		for (let i = 0; i < vezes; i++) for (const sentido of ["entrar", "sair"] as const) {
			const a = i * 2.4, r = sentido === "entrar" ? 9 + (i % 5) : 1.5;
			// Entra vindo de lados diferentes; sai de pontos diferentes lá de dentro.
			if (sentido === "entrar" || !cercado(cerca, await m.corpo.estado())) m.comando(`tp ${eu} ${(meio.x + Math.cos(a) * r).toFixed(2)} -60 ${(meio.z + Math.sin(a) * r).toFixed(2)}`);
			else await m.corpo.ir({ x: meio.x + Math.cos(a) * r, y: -60, z: meio.z + Math.sin(a) * r }, { alcance: 1, cavar: false, empilhar: false, segundos: 5 });
			await esperar(700);
			await m.corpo.parar();
			try {
				await passarPorteira(ctx, cerca, sentido);
				if (cercado(cerca, await m.corpo.estado()) === (sentido === "entrar")) conta[sentido]++;
				else erros.push(`${sentido} ${i}: disse que passou`);
			} catch (x) {
				const e = await m.corpo.estado();
				erros.push(`${sentido} ${i}: parou em ${e.x.toFixed(2)} ${e.z.toFixed(2)}`);
			}
		}
		const t = `${campo}, porteira em ${cerca.porteira.x} ${cerca.porteira.z}: entrou ${conta.entrar}/${vezes}, saiu ${conta.sair}/${vezes}, ${((Date.now() - comecou) / 1000 / vezes / 2).toFixed(1)} s por passagem. ${erros.slice(0, 12).join("; ")}`;
		m.anotar(t);
		console.log(t);
		if (erros.length > 0) ruins++;
	}
	else if (values.caso === "luz") {
		const ctx = new ContextoVivo({ corpo: m.corpo, memoria, jogo, registrar });
		ctx.usarReflexo(new Reflexos(ctx).agir);
		m.comando(`spreadplayers 0 0 0 8 false ${eu}`, `effect give ${eu} minecraft:saturation infinite 5`, `effect give ${eu} minecraft:haste infinite 1`, `give ${eu} iron_pickaxe`, `give ${eu} iron_axe`, `give ${eu} iron_shovel`, `give ${eu} cobblestone 64`, `give ${eu} torch 192`, `give ${eu} birch_fence 192`);
		await esperar(6_000);
		const p = await m.corpo.estado();
		const [x, y, z] = [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)];
		// Poços de 5 por 5 com 25 de fundo, um deles no meio, onde ficaria a "entrada" do projeto.
		for (const [dx, dz] of [[4, 4], [-22, 14], [18, -20]] as const) m.comando(`fill ${x + dx} ${y - 25} ${z + dz} ${x + dx + 4} ${y + 15} ${z + dz + 4} air`);
		await esperar(2_000);
		const area = { x: x - 35, z: z - 36, largura: 71, fundo: 72 };
		const comeco = Date.now();
		let fundo = p.y, voltas = 0, foi = 0, postas = 0, antes = 0, sobrou = 0;
		const abaixo = setInterval(() => void m.corpo.estado().then((e) => { fundo = Math.min(fundo, e.y); if (e.y < y - 14) foi++; }).catch(() => undefined), 500);
		try {
			for (; voltas < 4 && Date.now() - comeco < 15 * 60_000; voltas++) {
				const luz = await prepararLuz(ctx, area, y, "birch");
				if (voltas === 0) antes = luz.escuros;
				sobrou = luz.escuros;
				if (!luz.obra) break;
				const obra: Obra = { id: 800 + voltas, dono: "", nomeDoDono: "", nome: "luz", pedido: { terreno: "luz" }, fase: "erguendo", desenho: "estilo", perto: p, dimensao: p.dimensao, limpo: true, ...luz.obra };
				const desde = Date.now();
				let r = "";
				while (r !== "pronto" && Date.now() - comeco < 15 * 60_000) r = await avancarObra(ctx, obra, { salvar: () => {}, avancar: async (pedidos) => {
					const tem = await tenho(ctx);
					const falta = pedidos.filter((q) => (tem.get(q.item) ?? 0) < q.quantidade);
					m.comando(...falta.map((q) => `give ${eu} ${q.item} ${q.quantidade}`));
					if (falta.length > 0) await esperar(800);
					return falta.length === 0 ? "pronto" : "andou";
				} });
				postas += obra.certos ?? 0;
				const t = `luz, volta ${voltas + 1}: ${r || "sem fim"}, ${obra.certos}/${obra.total} blocos em ${((Date.now() - desde) / 1000).toFixed(0)} s`;
				m.anotar(t);
				console.log(t);
				if ((obra.certos ?? 0) < (obra.total ?? 0) * 0.1) break;
			}
		} catch (x) {
			ruins++;
			console.log(`luz: FALHOU: ${(x as Error).message}`);
		}
		clearInterval(abaixo);
		const t = `luz: ${postas} blocos postos em ${((Date.now() - comeco) / 1000).toFixed(0)} s, escuros ${antes} -> ${sobrou}; partiu de y ${y}, foi até y ${fundo.toFixed(0)}, ${(foi / 2).toFixed(0)} s abaixo de y ${y - 14}`;
		m.anotar(t);
		console.log(t);
	}
	else for (const caso of values.so.split(",")) {
		const [estilo, tamanho, madeira, andares, parede] = caso.split(":");
		const modelo = MODELOS.find((x) => x === estilo);
		const pedido = estilo === "mao" ? undefined : completar({ ...(modelo ? { modelo } : { estilo: estilo as Estilo, tamanho: tamanho as Tamanho }), ...(madeira ? { madeira: madeira.split("+")[0]! } : {}), ...(andares ? { andares: Number(andares) } : {}), ...(parede ? { parede } : {}) });
		const projeto: Projeto = pedido ? acabar(gerar(plantaDoEstilo(pedido, madeira?.split("+"))), TODO_LUXO) : cabana();
		const problemas = pedido ? validar(projeto) : [];
		if (problemas.length > 0) m.anotar(`projeto com problemas: ${problemas.join("; ")}`);
		const ctx = new ContextoVivo({ corpo: m.corpo, memoria, jogo, registrar });
		ctx.usarReflexo(new Reflexos(ctx).agir);
		await m.corpo.renascer().catch(() => undefined);
		m.comando(`clear ${eu}`, `spreadplayers ${casos++ * 80} 0 0 8 false ${eu}`, `effect give ${eu} minecraft:saturation 5 5`, `give ${eu} iron_pickaxe`, `give ${eu} iron_axe`, `give ${eu} iron_shovel`, `give ${eu} iron_sword`, `give ${eu} cooked_beef 16`, `give ${eu} dirt 64`);
		if (values.escudo) m.comando(`item replace entity ${eu} weapon.offhand with shield`);
		await esperar(4_000);
		const e = await m.corpo.estado();
		const comeco = Date.now();
		const linha = (t: string) => { m.anotar(t); console.log(`${caso}: ${t}`); };
		try {
			const obra: Obra = { id: casos, dono: "", nomeDoDono: "", nome: caso, pedido: pedido ?? {}, fase: "erguendo", desenho: "estilo", perto: e, dimensao: e.dimensao, ...await escolherTerreno(ctx, projeto, e) };
			let sem = 0;
			const conta = async () => (await conferirObra(ctx, obra)).certos;
			const longe = async () => { const p = await m.corpo.estado(); return Math.hypot(p.x - obra.origem!.x, p.z - obra.origem!.z); };
			/** Em que altura da obra ele é tirado dali, e como. */
			const sustos = values.caso === "fuga" ? [{ em: 0.25, como: "tp" }, { em: 0.5, como: "creeper" }, { em: 0.75, como: "tp" }] : [];
			let vigiando = values.caso === "fuga";
			const vigia = (async () => {
				for (const s of sustos) {
					while (vigiando && (obra.certos ?? 0) < s.em * (obra.total ?? Infinity)) await esperar(300);
					if (!vigiando) return;
					const antes = await conta();
					if (s.como === "tp") m.comando(`execute as ${eu} at @s positioned ~34 0 ~ positioned over motion_blocking_no_leaves run tp @s ~ ~ ~`);
					else m.comando(`execute as ${eu} at @s run summon creeper ~5 ~ ~`, `execute as ${eu} at @s run summon creeper ~-5 ~ ~`);
					let maior = 0;
					for (let i = 0; i < 10; i++, await esperar(400)) maior = Math.max(maior, await longe());
					if (s.como !== "tp") m.comando("kill @e[type=creeper]");
					const comecou = Date.now();
					while (vigiando && (await conta()) <= antes && Date.now() - comecou < 90_000) await esperar(500);
					linha(`susto (${s.como}) com ${antes} blocos certos: foi a ${maior.toFixed(0)} da obra; ${(await conta()) > antes ? `voltou a construir em ${((Date.now() - comecou) / 1000 + 4).toFixed(0)} s` : "NÃO voltou"}`);
				}
			})();
			let noite = 0;
			if (values.caso === "cama") {
				m.comando("time set midnight");
				memoria.guardar("amanheceu", Date.now() - 15 * 60_000);
			}
			for (let r = ""; r !== "pronto";) {
				const antes = obra.certos ?? 0;
				r = await avancarObra(ctx, obra, {
					salvar: () => {},
					avancar: async (pedidos) => {
						const tem = await tenho(ctx);
						const falta = pedidos.filter((p) => (tem.get(p.item) ?? 0) < p.quantidade);
						if (falta.length === 0) return "pronto";
						if (values.caso === "cama" && falta.some((p) => p.item.endsWith("_bed"))) linha(`foi atrás da cama ${noite && memoria.guardado<number>("amanheceu")! > noite ? "de dia" : "DE NOITE"}`);
						m.comando(...falta.map((p) => `give ${eu} ${p.item} ${p.quantidade - (tem.get(p.item) ?? 0)}`));
						await esperar(800);
						return "andou";
					},
				});
				if (values.caso === "cama" && r === "esperando") {
					noite ||= Date.now();
					sem = 0;
					if (Date.now() - noite > 45_000) {
						const p = await m.corpo.estado();
						const { x, z } = obra.projeto!.tamanho;
						const dentro = p.x > obra.origem!.x && p.x < obra.origem!.x + x && p.z > obra.origem!.z && p.z < obra.origem!.z + z;
						linha(`esperou 45 s ${dentro ? "dentro" : "FORA"} da casa, com ${obra.certos} de ${obra.total}; amanhece`);
						m.comando("time set day");
						memoria.guardar("amanheceu", Date.now());
					}
					continue;
				}
				sem = (obra.certos ?? 0) > antes ? 0 : sem + 1;
				if (sem > 12) throw new Error("parou de avançar");
			}
			vigiando = false;
			await vigia;
			const c = await conferirObra(ctx, obra);
			const ok = c.certos / c.total >= 0.98 && c.sobram.length === 0;
			if (!ok) ruins++;
			linha(`${ok ? "OK " : "RUIM"} ${c.certos}/${c.total} (${(100 * c.certos / c.total).toFixed(1)}%), sobram ${c.sobram.length}, em ${((Date.now() - comeco) / 1000).toFixed(0)} s, ${materiais(projeto.blocos).size} materiais, em ${obra.origem!.x} ${obra.origem!.y} ${obra.origem!.z}`);
			for (const f of c.faltam.slice(0, 8)) m.anotar(`   falta ${f.estado} em ${f.x} ${f.y} ${f.z}`);
		} catch (x) {
			ruins++;
			linha(`FALHOU em ${((Date.now() - comeco) / 1000).toFixed(0)} s: ${(x as Error).message}`);
		}
	}
} finally {
	await m.fechar();
}
process.exitCode = ruins > 0 ? 1 : 0;
