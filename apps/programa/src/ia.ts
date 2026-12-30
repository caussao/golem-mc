import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { arquivoDeUso, CerebroClaude, type Chamada, type ConfigIA, lerUso, SemIA, type Situacao } from "@golem/cerebro";
import { Jogo } from "@golem/planejador";
import { type Acesso, acessoIA } from "../../../ferramentas/instalacao/pecas.ts";
import { CHAVE, gravar } from "./configuracao.ts";
import { GASTO_DO_TESTE } from "./gastos.ts";

export const temChave = (arquivo = CHAVE): boolean => {
	try {
		return existsSync(arquivo) && readFileSync(arquivo, "utf8").trim() !== "";
	} catch {
		return false;
	}
};

/** A chave só entra: nada neste programa a devolve, nem em mensagens de erro. */
export function guardarChave(chave: unknown, arquivo = CHAVE): void {
	const limpa = typeof chave === "string" ? chave.trim() : "";
	if (limpa.length < 8 || limpa.length > 500 || /[^\x21-\x7e]/.test(limpa)) throw new Error("isso não parece uma chave: ela é uma palavra só, comprida, sem espaços");
	gravar(arquivo, `${limpa}\n`);
}

export const PORQUE: Record<string, string> = {
	"desligada": "a IA está desligada", "sem-acesso": "o serviço não aceitou o acesso", "teto": "o limite de gasto não deixou",
	"prazo": "demorou mais do que o tempo máximo", "fora-do-ar": "o serviço está fora do ar ou no limite", "recusada": "a IA não quis responder", "resposta-invalida": "a resposta veio em um formato errado",
};

/** Se dá para usar, sem gastar nada. */
export function acesso(config: ConfigIA): Promise<Acesso> {
	return acessoIA(Object.values(config.modelos), { ...(config.servico ? { servico: config.servico } : {}), ...(config.plano ? { plano: true as const } : {}) });
}

const FRASE = "tô com fome, dá um jeito nisso";
const SITUACAO: Situacao = {
	modo: "ajudante", atividade: "parado", vida: 20, fome: 17, dimensao: "overworld", posicao: { x: 0, y: 64, z: 0 },
	inventario: { bread: 6 }, fila: [], lugares: [], preferencias: [],
};

export type Teste = { ok: true; frase: string; chamada: Chamada } | { ok: false; motivo: string };

/** Uma frase curta de verdade, para medir o tempo e os tokens. */
export async function testar(config: ConfigIA, { dados, jar }: { dados: string; jar: string | undefined }): Promise<Teste> {
	if (!config.ligada) return { ok: false, motivo: "A IA está desligada: escolha uma das outras opções." };
	const a = await acesso(config);
	if (!a.ok) return { ok: false, motivo: `Não deu: ${a.detalhe}.` };
	if (!jar) return { ok: false, motivo: "O acesso funciona. Para o teste com uma frase, ligue o mundo uma vez antes: ele baixa a lista de itens do jogo." };
	const arquivoDeGasto = join(dados, GASTO_DO_TESTE);
	const antes = Date.now();
	let motivo = "";
	try {
		await new CerebroClaude({ config, jogo: await Jogo.doJar(jar), arquivoDeGasto }).entender({ de: "Ana", frase: FRASE, situacao: SITUACAO });
	} catch (e) {
		motivo = e instanceof SemIA ? PORQUE[e.motivo] ?? e.motivo : "aconteceu um erro inesperado";
	}
	const chamada = lerUso(arquivoDeUso(arquivoDeGasto), antes).at(-1);
	if (motivo || !chamada) return { ok: false, motivo: `Não deu: ${motivo || "não houve resposta"}.` };
	return { ok: true, frase: FRASE, chamada };
}
