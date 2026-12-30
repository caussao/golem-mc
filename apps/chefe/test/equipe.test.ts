/** Três Golems de verdade (o gerente inteiro, a porta e o quadro comum) num mundo de papel que é o mesmo para todos. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as dormir } from "node:timers/promises";
import { confere, type Lote, type Projeto } from "@golem/construcao";
import type { Corpo } from "@golem/corpo";
import { avancarObra, type Contexto, cuidarDaLavoura, cuidarDoBosque, Elos, Falha, type MeiosDaObra } from "@golem/habilidades";
import { Memoria, Quadro } from "@golem/memoria";
import { Jogo } from "@golem/planejador";
import { MundoFalso } from "../../../packages/habilidades/test/mundo-falso.ts";
import { Gerente } from "../../golem/src/gerente.ts";
import { abrirPorta } from "../../golem/src/porta.ts";
import { Chefe } from "../src/chefe.ts";
import { pelaPorta } from "../src/contato.ts";

/** Uma reserva dura 45 s; aqui, só o bastante para o sinal de vida de 4 em 4 s. */
const VIDA = 7000;
const donos = [{ nome: "Ana", uuid: "a" }];
type Mexida = { quem: string; estado: string };

/** O mapa comum, anotando quem mexeu em cada bloco. */
class MapaComum extends Map<string, string> {
	readonly #comum: Map<string, string>;
	readonly #mexidas: Map<string, Mexida[]>;
	readonly #quem: string;
	constructor(comum: Map<string, string>, mexidas: Map<string, Mexida[]>, quem: string) {
		super();
		this.#comum = comum;
		this.#mexidas = mexidas;
		this.#quem = quem;
	}
	override get(k: string) { return this.#comum.get(k); }
	override set(k: string, v: string) {
		this.#mexidas.set(k, [...this.#mexidas.get(k) ?? [], { quem: this.#quem, estado: v }]);
		this.#comum.set(k, v);
		return this;
	}
}

test("três Golems fazem a vila no mesmo mundo; um é desligado no meio e ela termina, sem bloco disputado", async (t) => {
	const pasta = mkdtempSync(join(tmpdir(), "golem-"));
	const comum = new Map<string, string>();
	const mexidas = new Map<string, Mexida[]>();
	/** Chão com um degrau: a vila sobe com ele. */
	const chao = (_: number, z: number) => (z > 6 ? 64 : 63);

	const ligar = async (nome: string, x: number) => {
		const m = new MundoFalso({ x: x + 0.5, y: 64, z: 0.5 }, chao, new MapaComum(comum, mexidas, nome));
		const base = m.contexto().corpo;
		const vazio: Record<string, unknown> = {
			ouvir: [], entidades: [], vestido: [], varrer: { dimensao: "overworld", raio: 1, pedacos: [], pontos: [], achados: [] }, janela: { aberta: false, tipo: "", tamanho: 0, itens: [] },
		};
		// Baú de papel não abre: dizer logo, em vez de esperar a janela de cada um dos trinta.
		const abrir = async () => { throw new Falha("baú de papel"); };
		const corpo = new Proxy(base, { get: (alvo, n: string) => (n === "abrir" ? abrir : alvo[n as keyof Corpo] ?? (async () => vazio[n])) });
		const memoria = new Memoria(join(pasta, `${nome}.db`));
		// Material nunca falta: também há cama nos baús para cada casa.
		memoria.guardar("meus", ["0,64,-9"]);
		memoria.lembrar({ tipo: "bau", chave: "chest", dimensao: "overworld", x: 0, y: 64, z: -9, dados: { itens: { white_bed: 64 } } });
		const quadro = new Quadro(join(pasta, "equipe.db"), nome, Date.now, VIDA);
		// O relógio do jogo não interessa aqui; as interrupções, sim.
		const semEspera = (ctx: Contexto) => new Proxy(ctx, { get: (alvo, n) => (n === "respirar" ? () => alvo.respirar(0) : Reflect.get(alvo, n, alvo) as unknown) });
		// Material nunca falta, nem água no balde: aqui se prova a divisão do trabalho.
		const comTudo = (meios: MeiosDaObra): MeiosDaObra => ({
			...meios,
			avancar: async (pedidos) => {
				const falta = pedidos.map((p) => [p.item === "bucket" ? "water_bucket" : p.item, p.quantidade] as const).map(([i, n]) => [i, n - (m.itens.get(i) ?? 0)] as const).filter(([, n]) => n > 0);
				m.dar(falta);
				return falta.length > 0 ? "andou" : "pronto";
			},
		});
		const g = new Gerente({
			corpo, memoria, nome, donos, modo: "ajudante", jogo: new Jogo([], new Map(), new Map()), elos: new Elos(quadro),
			obras: {
				avancarObra: (ctx, o, meios) => avancarObra(semEspera(ctx), o, comTudo(meios)),
				cuidarDoBosque: (ctx, o, meios, comecar) => cuidarDoBosque(semEspera(ctx), o, comTudo(meios), comecar),
				cuidarDaLavoura: (ctx, o, meios, comecar) => cuidarDaLavoura(semEspera(ctx), o, comTudo(meios), comecar),
			},
		});
		const arquivo = join(pasta, `${nome}.json`);
		const porta = await abrirPorta(g, { arquivo, porta: 0 });
		const rodando = g.rodar();
		let ligado = true;
		return {
			nome, arquivo, m,
			desligar: async () => {
				if (!ligado) return;
				ligado = false;
				await porta.fechar();
				g.encerrar();
				await rodando;
				quadro.fechar();
				memoria.fechar();
			},
		};
	};
	const golems = await Promise.all([ligar("G1", -3), ligar("G2", 0), ligar("G3", 3)]);
	const memoria = new Memoria(join(pasta, "chefe.db"));
	const diario: string[] = [];
	const chefe = new Chefe({ contatos: golems.map((g) => pelaPorta(g.arquivo)), donos, memoria, registrar: (x) => void diario.push(x), preparar: false, prazos: { caiu: VIDA + 1000, chegada: 1500, castigo: 500 } });
	t.after(async () => {
		await chefe.encerrar();
		await Promise.all(golems.map((g) => g.desligar()));
		memoria.fechar();
		rmSync(pasta, { recursive: true, force: true, maxRetries: 5 });
	});
	const ate = async (oque: string, pronto: () => boolean, ms: number) => {
		for (const fim = Date.now() + ms; !pronto(); await dormir(100)) {
			assert.ok(Date.now() < fim, `esperei demais: ${oque}\n${diario.slice(-25).join("\n")}`);
			await chefe.passo();
		}
	};

	await chefe.passo();
	await chefe.pedir(donos[0]!, "faz uma vila com 4 casas pequenas");
	await ate("o plano", () => chefe.fase === "erguendo", 60_000);
	const certo = (l: Lote, b: Projeto["blocos"][number]) => {
		return confere(b.estado, golems[1]!.m.estado({ x: l.origem!.x + b.x, y: l.origem!.y + b.y, z: l.origem!.z + b.z }));
	};

	// Desliga o primeiro com a casa dele pela metade. O chão que já estava lá não conta como trabalho dele.
	const dele = (l: Lote, b: Projeto["blocos"][number]) => mexidas.get(`${l.origem!.x + b.x},${l.origem!.y + b.y},${l.origem!.z + b.z}`)?.some((x) => x.quem === "G1") === true;
	const caido = golems[0]!;
	const metade = () => {
		const e = chefe.entregas.find((x) => x.golem === caido.arquivo && x.lote !== undefined);
		const l = e && chefe.vila!.lotes.find((x) => x.id === e.lote);
		return l?.tipo === "casa" && l.projeto!.blocos.filter((b) => dele(l, b) && certo(l, b)).length > l.projeto!.blocos.length * 0.3 ? l : undefined;
	};
	await ate("metade de uma casa", () => metade() !== undefined, 60_000);
	const largada = metade()!;
	await caido.desligar();
	assert.match(await chefe.pedir(donos[0]!, "mais uma cabana"), /acrescentei/);

	await ate("a vila", () => chefe.fase === "pronta", 240_000);
	const lotes = chefe.vila!.lotes.filter((l) => l.projeto);
	assert.equal(lotes.filter((l) => l.tipo === "casa" && !l.dormitorio).length, 6, "as 4, a pedida e o armazém");
	assert.equal(lotes.filter((l) => l.dormitorio).length, 1);
	const mudas = [...comum.values()].filter((v) => v.endsWith("_sapling")).length;
	assert.ok(mudas >= 6, `o bosque começado: ${mudas} mudas`);
	for (const l of lotes) {
		const faltam = l.projeto!.blocos.filter((b) => !certo(l, b));
		if (!l.dormitorio) assert.deepEqual(faltam, [], `${l.nome} está inteira`);
		// O dormitório se entrega assim que fecha. O resto fica para a vistoria, que aqui, sem preparo, não há: mas o chefe sabe o que falta.
		else {
			assert.deepEqual(faltam.filter((b) => !b.estado.includes("torch") && b.y > 0), [], "o dormitório fecha");
			if (faltam.length > 0) assert.match(diario.join("\n"), /dormitório está de pé, por \S+, com \d+ blocos? a consertar/);
		}
	}

	const dentro = (l: Lote, x: number, z: number) => x >= l.area.x && z >= l.area.z && x < l.area.x + l.area.largura && z < l.area.z + l.area.fundo;
	const horta = lotes.find((l) => l.tipo === "plantacao")!;
	const trigo = [...comum].filter(([k, v]) => { const [x, , z] = k.split(",").map(Number) as [number, number, number]; return v.startsWith("wheat") && dentro(horta, x, z); });
	assert.ok(trigo.length >= 8, `${trigo.length} pés de trigo`);

	// Dois só mexem no mesmo bloco na casa que passou de mãos.
	const disputados = [...mexidas].filter(([k, quem]) => {
		const [x, , z] = k.split(",").map(Number) as [number, number, number];
		return new Set(quem.map((q) => q.quem)).size > 1 && !dentro(largada, x, z);
	});
	assert.deepEqual(disputados, []);
	const quemFez = new Set([...mexidas.values()].flat().map((x) => x.quem));
	assert.equal(quemFez.size, 3);
	assert.ok(diario.some((x) => /G1 caiu/.test(x)));
	assert.ok(!diario.some((x) => /está com G/.test(x)), "quando a obra muda de mãos, a reserva de quem caiu já venceu");
});
