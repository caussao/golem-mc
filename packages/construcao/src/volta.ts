import type { Pos } from "@golem/corpo";
import type { Projeto } from "./contrato.ts";

/** Até onde o terreno em volta de uma obra vira encosta. */
export const ATE_ONDE = 8;
/** Mais terra do que isto, de uma obra só, não vale a encosta inteira: ela fica mais curta. */
const MUITA_TERRA = 400;
/** Trazer terra custa mais que tirar. */
const MUITO_ATERRO = 200;
/** Livre e na altura do piso, encostado nas paredes. */
export const CORREDOR = 2;

/** Uma coluna de altura certa: piso de casa, canteiro ou calçada. `folga`: até que distância o chão em volta fica no nível dela. */
export interface Firme { x: number; z: number; y: number; folga: number; dono: number }
/** Uma coluna do terreno a acertar: hoje o chão está em `de` e deve ficar em `para`. Cuida dela a obra mais perto. */
export interface Encosta { x: number; z: number; d: number; dono: number; de: number; para: number }

/**
 * O terreno em volta do que se constrói, em degraus de um bloco: morro encostado é cortado, vão e beirada são aterrados.
 * Cada coluna respeita todas as obras por perto ao mesmo tempo, para uma não cavar o que a outra encheu.
 * `chao` dá o topo do chão no mundo, ou `undefined` onde não se mexe.
 */
export function encostas(firmes: readonly Firme[], janela: { x: number; z: number; largura: number; fundo: number }, chao: (x: number, z: number) => number | undefined): Encosta[] {
	const { x: X, z: Z, largura: L, fundo: F } = janela;
	const nome = (x: number, z: number) => `${x},${z}`;
	const ocupada = new Set(firmes.map((f) => nome(f.x, f.z)));
	const n = L * F;
	const perto = new Float64Array(n).fill(Infinity);
	const minimo = new Float64Array(n).fill(-Infinity), maximo = new Float64Array(n).fill(Infinity);
	const de: (Firme | undefined)[] = new Array(n);
	for (const f of firmes) {
		// Quem está no meio nunca é o mais perto de fora.
		if (ocupada.has(nome(f.x + 1, f.z)) && ocupada.has(nome(f.x - 1, f.z)) && ocupada.has(nome(f.x, f.z + 1)) && ocupada.has(nome(f.x, f.z - 1))) continue;
		for (let z = Math.max(Z, f.z - ATE_ONDE); z <= Math.min(Z + F - 1, f.z + ATE_ONDE); z++) for (let x = Math.max(X, f.x - ATE_ONDE); x <= Math.min(X + L - 1, f.x + ATE_ONDE); x++) {
			const [dx, dz] = [Math.abs(x - f.x), Math.abs(z - f.z)];
			const d = Math.max(dx, dz), sobe = Math.max(0, d - f.folga), i = (z - Z) * L + x - X;
			minimo[i] = Math.max(minimo[i]!, f.y - sobe);
			maximo[i] = Math.min(maximo[i]!, f.y + sobe);
			// Na mesma distância, a reta antes da diagonal, e o dono de número menor: a conta feita por qualquer um dá o mesmo.
			const nota = d * 4096 + (dx + dz) * 64 + f.dono / 1024;
			if (nota < perto[i]!) {
				perto[i] = nota;
				de[i] = f;
			}
		}
	}
	const saida: Encosta[] = [];
	for (let i = 0; i < n; i++) {
		const f = de[i];
		if (!f) continue;
		const x = X + i % L, z = Z + Math.floor(i / L);
		const y = ocupada.has(nome(x, z)) ? undefined : chao(x, z);
		if (y === undefined) continue;
		const d = Math.floor(perto[i]! / 4096), sobe = Math.max(0, d - f.folga);
		// Duas obras em alturas que não se conciliam: vale a mais perto.
		const [a, b] = minimo[i]! <= maximo[i]! ? [minimo[i]!, maximo[i]!] : [f.y - sobe, f.y + sobe];
		saida.push({ x, z, d, dono: f.dono, de: y, para: Math.min(b, Math.max(a, y)) });
	}
	return saida;
}

/** O que tirar e o que pôr para o terreno ficar assim, em coordenadas da obra. Se for terra demais, só a parte mais perto dela. */
export function moldar(colunas: readonly Encosta[], projeto: Projeto, origem: Pos): { volta: Pos[]; aterro: Pos[] } {
	const ate = (quanto: (e: Encosta) => number, teto: number) => {
		const porPasso = new Array<number>(ATE_ONDE + 1).fill(0);
		for (const e of colunas) porPasso[e.d]! += Math.max(0, quanto(e));
		let [soma, r] = [0, 0];
		// O primeiro passo vale sempre: terra na parede ou vão na porta não ficam.
		while (r < ATE_ONDE && (r < 1 || soma + porPasso[r + 1]! <= teto)) soma += porPasso[++r]!;
		return r;
	};
	const corte = ate((e) => e.de - e.para, MUITA_TERRA), enche = ate((e) => e.para - e.de, MUITO_ATERRO);
	const doProjeto = new Set([...projeto.blocos, ...projeto.vazios].map((p) => `${p.x},${p.y},${p.z}`));
	const volta: Pos[] = [], aterro: Pos[] = [];
	for (const { x, z, d, de, para } of colunas) {
		const aqui = (y: number) => ({ x: x - origem.x, y: y - origem.y, z: z - origem.z });
		const livre = (p: Pos) => !doProjeto.has(`${p.x},${p.y},${p.z}`);
		if (d <= corte) for (let y = de; y > para; y--) if (livre(aqui(y))) volta.push(aqui(y));
		if (d <= enche) for (let y = de + 1; y <= para; y++) if (livre(aqui(y))) aterro.push(aqui(y));
	}
	return { volta, aterro };
}

/** As colunas em que a obra tem piso ou parede. O beiral fica no alto: embaixo dele também é volta da casa. */
export function firmesDe(projeto: Projeto, origem: Pos, folga = CORREDOR, dono = 0): Firme[] {
	const colunas = new Map(projeto.blocos.filter((b) => b.y <= 2).map((b) => [`${b.x},${b.z}`, b]));
	return [...colunas.values()].map((b) => ({ x: origem.x + b.x, z: origem.z + b.z, y: origem.y, folga, dono }));
}

/** A terra a tirar e a pôr em volta de uma casa sozinha: um corredor na altura do piso, colado nas paredes, e degraus até o terreno. */
export function terraEmVolta(projeto: Projeto, origem: Pos, chao: (x: number, z: number) => number | undefined): { volta: Pos[]; aterro: Pos[] } {
	const { x, z } = projeto.tamanho;
	return moldar(encostas(firmesDe(projeto, origem), { x: origem.x - ATE_ONDE, z: origem.z - ATE_ONDE, largura: x + 2 * ATE_ONDE, fundo: z + 2 * ATE_ONDE }, chao), projeto, origem);
}
