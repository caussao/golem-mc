import { comoSePoe, lerEstado, type Obra } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { BLOCOS_COMUNS, Canteiro, conferirObra, type Contexto, dividir, Falha, irPara } from "@golem/habilidades";

/** O que está errado numa obra que devia estar pronta. */
export interface Vistoria {
	certos: number;
	total: number;
	/** Quantos blocos dá para consertar, e os primeiros deles. */
	erros: number;
	amostra: string[];
	/** Terra por cortar ou por aterrar longe das paredes: não fecha nem estraga nada, e não conta como erro. */
	terra: number;
	/** A mesma obra, sem o que um morador trocou de propósito. Ausente: nada a consertar. */
	conserto?: Obra;
}

/** O que sobra de uma obra ou de uma explosão. Baú, tocha e cerca no caminho são de alguém. */
const ENTULHO = /^(grass_block|(coarse_|rooted_)?dirt|podzol|mud|(red_)?sand|gravel|stone|deepslate|(\w+_)?leaves)$/;
/** Morro que já estava lá. Pedregulho, não: esse alguém pôs. */
const NATURAL = /^(grass_block|(coarse_|rooted_)?dirt|podzol|mud|(red_)?sand|gravel|stone|deepslate|andesite|diorite|granite|tuff|clay)$/;
const deEntulho = (id: string) => BLOCOS_COMUNS.includes(id) || ENTULHO.test(id);
const chave = (p: Pos) => `${p.x},${p.y},${p.z}`;

/** Vai até lá e compara cada bloco com o projeto, os vãos e a terra encostada também. */
export async function vistoriarObra(ctx: Contexto, obra: Obra): Promise<Vistoria> {
	const { partes: _, ...resto } = obra;
	const pronta: Obra = { ...resto, limpo: true };
	const projeto = obra.projeto!, o = obra.origem!;
	const quer = new Map(projeto.blocos.map((b) => [chave(b), b.estado]));
	const r: Vistoria = { certos: 0, total: 0, erros: 0, amostra: [], terra: 0 };
	const { x: L, z: F } = projeto.tamanho, corte = new Set((obra.volta ?? []).map(chave)), aterro = new Set((obra.alicerce ?? []).map(chave));
	/** Encostada na obra a terra tapa porta e parede, ou deixa vão; daí para fora é só a encosta. */
	const daEncosta = (p: Pos, tem: string, tirar: boolean) => Math.max(-p.x, p.x - L + 1, -p.z, p.z - F + 1) > 1 && (tirar ? corte.has(chave(p)) && NATURAL.test(tem) : aterro.has(chave(p)));
	/** O que alguém pôs no lugar de outra coisa fica como está. */
	const ficam = new Set<string>();
	await conferirObra(ctx, pronta);
	for (const parte of dividir(projeto.tamanho) ?? [undefined]) {
		const c = new Canteiro(pronta, parte);
		const ler = async () => {
			const celulas = [...c.celulas()];
			for (let i = 0; i < celulas.length; i += 500) for (const b of await ctx.corpo.blocos(celulas.slice(i, i + 500))) c.anotar(b);
		};
		await ler();
		if (!c.lido && parte) {
			await irPara(ctx, { x: o.x + parte.x + parte.largura / 2, y: o.y + 1, z: o.z + parte.z + parte.fundo / 2 }, { alcance: 6, prazo: 120 });
			await ler();
		}
		if (!c.lido) throw new Falha("a obra está fora do que eu enxergo");
		const { certos, total } = c.conferir(), p = c.pendencias();
		r.certos += certos;
		r.total += total;
		for (const t of [...p.limpar, ...p.estrutura, ...p.andaime, ...p.mobilia]) {
			const la = { x: t.x - o.x, y: t.y - o.y, z: t.z - o.z }, tem = c.ver(t)!.id, estado = quer.get(chave(la));
			if (t.fazer === "tirar" && !deEntulho(tem) && !(estado && lerEstado(comoSePoe(estado)).id === tem)) {
				ficam.add(chave(la));
				continue;
			}
			if (daEncosta(la, tem, t.fazer === "tirar")) {
				r.terra++;
				continue;
			}
			r.erros++;
			if (r.amostra.length < 3) r.amostra.push(t.fazer === "tirar" ? `sobra ${tem} em ${t.x} ${t.y} ${t.z}` : `falta ${lerEstado(t.estado).id} em ${t.x} ${t.y} ${t.z}`);
		}
	}
	if (r.erros + r.terra === 0) return r;
	const mexe = <T extends Pos>(lista: readonly T[]) => lista.filter((p) => !ficam.has(chave(p)));
	return { ...r, conserto: { ...pronta, projeto: { ...projeto, blocos: mexe(projeto.blocos), vazios: mexe(projeto.vazios) }, alicerce: mexe(obra.alicerce ?? []), volta: mexe(obra.volta ?? []) } };
}
