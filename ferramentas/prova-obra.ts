/**
 * Só o canteiro, no jogo de verdade: escolher terreno, pôr cada bloco, usar e tirar andaime, conferir.
 * O material é dado pelo console; conseguir material é assunto da `prova-casas.ts`.
 *
 *   node ferramentas/prova-obra.ts --vaga 1 --semente plano --so cabana:pequena,pedra:media:spruce
 */
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { completar, type Estilo, gerar, materiais, type Obra, plantaDoEstilo, type Projeto, type Tamanho, validar } from "@golem/construcao";
import { avancarObra, conferirObra, ContextoVivo, escolherTerreno, Reflexos, tenho } from "@golem/habilidades";
import { Memoria } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { cabana } from "../packages/habilidades/test/cabana.ts";
import { MundoDeTeste } from "./jogo-de-teste.ts";
import { SERVIDOR_REAL } from "./servidor.ts";

const { values } = parseArgs({ options: { vaga: { type: "string", default: "1" }, semente: { type: "string", default: "plano" }, so: { type: "string", default: "cabana:pequena" }, monstros: { type: "boolean", default: false } } });
const plano = values.semente === "plano";
const nome = `obra-${values.vaga}`;
const m = await MundoDeTeste.abrir({
	vaga: Number(values.vaga), semente: values.semente, jogadores: [], donos: [], diario: nome,
	...(plano ? { propriedades: { "level-type": "minecraft\\:flat", "generate-structures": "false" } } : {}),
});
let ruins = 0;
try {
	m.comando(...(values.monstros ? [] : ["gamerule spawn_mobs false", "gamerule advance_time false", "time set day", "kill @e[type=!player]"]));
	const jogo = await Jogo.doJar(join(SERVIDOR_REAL.pasta, "versions/26.4.1/server-26.4.1.jar"));
	const registrar = (t: string) => m.anotar(t);
	const memoria = new Memoria(":memory:");
	let casos = 0;
	for (const caso of values.so.split(",")) {
		const [estilo, tamanho, madeira, andares, parede] = caso.split(":");
		const pedido = estilo === "mao" ? undefined : completar({ estilo: estilo as Estilo, tamanho: tamanho as Tamanho, ...(madeira ? { madeira } : {}), ...(andares ? { andares: Number(andares) } : {}), ...(parede ? { parede } : {}) });
		const projeto: Projeto = pedido ? gerar(plantaDoEstilo(pedido)) : cabana();
		const problemas = pedido ? validar(projeto) : [];
		if (problemas.length > 0) m.anotar(`projeto com problemas: ${problemas.join("; ")}`);
		const ctx = new ContextoVivo({ corpo: m.corpo, memoria, jogo, registrar });
		ctx.usarReflexo(new Reflexos(ctx).agir);
		await m.corpo.renascer().catch(() => undefined);
		m.comando("clear Golem", `spreadplayers ${casos++ * 80} 0 0 8 false Golem`, "effect give Golem minecraft:saturation 5 5", "give Golem iron_pickaxe", "give Golem iron_axe", "give Golem iron_shovel", "give Golem iron_sword", "give Golem cooked_beef 16", "give Golem dirt 64");
		await esperar(4_000);
		const e = await m.corpo.estado();
		const comeco = Date.now();
		const linha = (t: string) => { m.anotar(t); console.log(`${caso}: ${t}`); };
		try {
			const obra: Obra = { id: casos, dono: "", nomeDoDono: "", nome: caso, pedido: pedido ?? {}, fase: "erguendo", desenho: "estilo", perto: e, dimensao: e.dimensao, ...await escolherTerreno(ctx, projeto, e) };
			let sem = 0;
			for (let r = ""; r !== "pronto";) {
				const antes = obra.certos ?? 0;
				r = await avancarObra(ctx, obra, {
					salvar: () => {},
					avancar: async (pedidos) => {
						const tem = await tenho(ctx);
						const falta = pedidos.filter((p) => (tem.get(p.item) ?? 0) < p.quantidade);
						if (falta.length === 0) return "pronto";
						m.comando(...falta.map((p) => `give Golem ${p.item} ${p.quantidade - (tem.get(p.item) ?? 0)}`));
						await esperar(800);
						return "andou";
					},
				});
				sem = (obra.certos ?? 0) > antes ? 0 : sem + 1;
				if (sem > 12) throw new Error("parou de avançar");
			}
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
