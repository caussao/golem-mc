import { expandir, lugarComum, semAcento } from "./lugares.ts";
import { type Achado, confianca, type Lugar, type Memoria, type Tipo } from "./memoria.ts";

type Ponto = { x: number; y: number; z: number; dimensao: string };

const MAX_PREFERENCIAS = 20;
const MAX_LICOES = 100;
const mesmoNome = (nome: string) => semAcento(nome).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Dá nome a um lugar. Usar o mesmo nome de novo muda o lugar, mesmo que seja para outra dimensão. */
export function marcar(m: Memoria, nome: string, onde: Ponto, quem: string): void {
	const chave = mesmoNome(nome);
	if (!chave) throw new Error("o lugar precisa de um nome");
	const { dimensao, x, y, z } = onde;
	m.lembrar({ tipo: "marcado", chave, dimensao, x, y, z, celula: "nome", origem: "contado", dados: { nome: nome.trim(), quem } });
	for (const l of m.todos("marcado")) if (l.chave === chave && l.dimensao !== dimensao) m.esquecer(l.id);
}

/** Devolve quantos lugares esqueceu. */
export function esquecerMarcado(m: Memoria, nome: string): number {
	const saem = m.todos("marcado").filter((l) => l.chave === mesmoNome(nome));
	for (const l of saem) m.esquecer(l.id);
	return saem.length;
}

/** Os lugares com nome, do mais recente ao mais antigo. O nome como o dono disse fica em `dados.nome`. */
export const marcados = (m: Memoria, dimensao?: string): Lugar[] => m.todos("marcado", dimensao).sort((a, b) => b.vistoUltimo - a.vistoUltimo);

/**
 * Onde fica isso? Aceita o nome dado por um dono, o nome em português ou o do jogo.
 * Os lugares com nome vêm primeiro; o resto, por tipo. Só olha a dimensão de `perto`.
 */
export function acharLugar(m: Memoria, termo: string, perto: Ponto, limite = 5): Achado[] {
	const agora = Date.now();
	const chegar = (l: Lugar): Achado => ({ ...l, distancia: Math.hypot(l.x - perto.x, l.y - perto.y, l.z - perto.z), confianca: confianca(l, agora) });
	const maisPerto = (a: Achado, b: Achado) => a.distancia - b.distancia;
	const nome = mesmoNome(termo);
	const comum = lugarComum(termo);
	const comNome = m.todos("marcado", perto.dimensao).map(chegar);

	const achados = comNome.filter((l) => l.chave === nome);
	// "Vai pra casa" chega aqui como `base`. Se um dono deu o nome "casa" a um lugar, é de lá que ele fala.
	if (comum) achados.push(...comNome.filter((l) => l.chave !== nome && lugarComum(l.chave)?.chave === comum.chave).sort(maisPerto));

	const base = comum?.chave === "base" ? m.guardado<Ponto | null>("base") : undefined;
	if (base?.dimensao === perto.dimensao) {
		achados.push({
			...chegar({
				id: 0, tipo: "construcao", chave: "base", dimensao: base.dimensao, x: base.x, y: base.y, z: base.z, quantidade: 1,
				origem: "visto", dados: {}, vistoPrimeiro: agora, vistoUltimo: agora, esgotado: false,
			}),
		});
	}

	const { blocos, itens } = expandir(comum?.chave ?? termo.replace(/^minecraft:/, ""));
	const porTipo = (tipo: Tipo, chaves: readonly string[]) => {
		const falta = limite - achados.length;
		if (falta > 0) achados.push(...m.buscar({ tipo, chaves, perto, limite: falta }));
	};
	if (comum && comum.chave !== "base") porTipo(comum.tipo, blocos);
	else if (!comum) for (const tipo of ["recurso", "estrutura", "bioma", "construcao", "estacao", "mob", "perigo"] as const) porTipo(tipo, blocos);
	if (achados.length < limite) {
		achados.push(...m.todos("bau", perto.dimensao).filter((l) => !l.esgotado).filter((l) => {
			const dentro = (l.dados.itens ?? {}) as Record<string, number>;
			return !l.esgotado && itens.some((i) => (dentro[i] ?? 0) > 0);
		}).map(chegar).sort(maisPerto));
	}
	// "Onde fica a mina?" quando só existe a "mina velha".
	if (achados.length === 0 && nome.length > 2) achados.push(...comNome.filter((l) => nome.split(" ").every((p) => l.chave.split(" ").includes(p))).sort(maisPerto));
	return achados.slice(0, limite);
}

interface Preferencia { texto: string; quem: string }
const linha = (p: Preferencia) => `${p.quem}: ${p.texto}`;
const lerPreferencias = (m: Memoria) => m.guardado<Preferencia[]>("preferencias") ?? [];

export function preferir(m: Memoria, texto: string, quem: string): void {
	const nova = { texto: texto.trim(), quem };
	const outras = lerPreferencias(m).filter((p) => mesmoNome(linha(p)) !== mesmoNome(linha(nova)));
	m.guardar("preferencias", [...outras, nova].slice(-MAX_PREFERENCIAS));
}

/** Uma por linha, com quem disse: `Ana: prefiro abeto`. A mais nova fica no fim. */
export const preferencias = (m: Memoria): string[] => lerPreferencias(m).map(linha);

/** Aceita a frase sozinha ou a linha como `preferencias` mostra. Devolve quantas apagou. */
export function despreferir(m: Memoria, texto: string): number {
	const antes = lerPreferencias(m);
	const ficam = antes.filter((p) => ![p.texto, linha(p)].some((t) => mesmoNome(t) === mesmoNome(texto)));
	if (ficam.length < antes.length) m.guardar("preferencias", ficam);
	return antes.length - ficam.length;
}

interface Dito { quando: number; quem: string; texto: string }
const MAX_DITOS = 40;

/** Guarda o que se disse. `quem`: o nome da pessoa, ou nada se foi ele mesmo. */
export function anotarDito(m: Memoria, texto: string, quem = "", agora = Date.now()): void {
	if (!texto.trim()) return;
	m.guardar("conversa", [...m.guardado<Dito[]>("conversa") ?? [], { quando: agora, quem, texto: texto.trim().slice(0, 300) }].slice(-MAX_DITOS));
}

/** As últimas, da mais antiga para a mais nova: `há 5 min, Ana: faz uma casa`. */
export function ultimosDitos(m: Memoria, quantos = 10, agora = Date.now()): string[] {
	const ha = (ms: number) => { const min = Math.max(0, Math.round(ms / 60_000)); return min < 60 ? `há ${min} min` : min < 48 * 60 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dias`; };
	return (m.guardado<Dito[]>("conversa") ?? []).slice(-quantos).map((d) => `${ha(agora - d.quando)}, ${d.quem || "você"}: ${d.texto}`);
}

interface Licao { assunto: string; licao: string; vezes: number }
const lerLicoes = (m: Memoria) => m.guardado<Licao[]>("licoes") ?? [];

/** Anota o que aconteceu. Só vira lição se o mesmo assunto se repetir: um azar isolado não é regra. */
export function aprender(m: Memoria, assunto: string, licao: string): void {
	const todas = lerLicoes(m);
	const i = todas.findIndex((l) => l.assunto === assunto);
	const antiga = i < 0 ? undefined : todas.splice(i, 1)[0];
	todas.push({ assunto, licao, vezes: (antiga?.vezes ?? 0) + 1 });
	if (todas.length > MAX_LICOES) todas.splice(Math.max(0, todas.findIndex((l) => l.vezes === 1)), 1);
	m.guardar("licoes", todas);
}

/** As lições confirmadas, até 20. A mais recente fica no fim. */
export const licoes = (m: Memoria): string[] => lerLicoes(m).filter((l) => l.vezes > 1).slice(-20).map((l) => l.licao);
