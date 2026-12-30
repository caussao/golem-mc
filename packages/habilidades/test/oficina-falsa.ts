/** Um inventário e uma bancada de papel: cada clique vale, e a receita sai como no jogo. */
import type { Jogo, Receita } from "@golem/planejador";
import { MundoFalso } from "./mundo-falso.ts";

export const mundoDe = new WeakMap<object, MundoFalso>();
/** O que ele fabrica com isto na mochila; cada receita sai na hora, sem janela. */
export async function naOficina(jogo: Jogo, itens: Record<string, number>, fazer: (ctx: ReturnType<MundoFalso["contexto"]>) => Promise<boolean>, receitas: readonly Receita[] = jogo.receitas) {
	const w = new MundoFalso({ x: 0.5, y: 64, z: 0.5 });
	w.mundo.set("2,64,0", "crafting_table");
	w.dar(Object.entries(itens));
	const ctx = Object.assign(w.contexto(), { jogo });
	mundoDe.set(ctx, w);
	const grade = new Map<number, { item: string; n: number }>();
	let mao: { item: string; n: number } | undefined;
	let aberta = false;
	const [lado, base] = [() => (aberta ? 3 : 2), () => (aberta ? 10 : 9)];
	const pilhas = () => ctx.corpo.inventario();
	const noVao = async (l: number) => (await pilhas()).find((p) => base() + (p.espaco < 9 ? 27 + p.espaco : p.espaco - 9) === l);
	/** O que a grade dá agora. */
	const sai = () => receitas.find((r) => Array.from({ length: lado() ** 2 }, (_, i) => {
		const [x, y] = [i % lado(), Math.floor(i / lado())];
		const [ha, quer] = [grade.get(1 + i)?.item, x < r.largura ? r.grade[y * r.largura + x] : undefined];
		return ha === undefined ? !quer : quer?.includes(ha) === true;
	}).every(Boolean));
	const guardar = (v: { item: string; n: number }) => w.dar([[v.item, v.n]]);
	Object.assign(ctx.memoria, { todos: () => [{ id: 1, tipo: "estacao", chave: "crafting_table", dimensao: "overworld", x: 2, y: 64, z: 0 }] });
	Object.assign(ctx.corpo, {
		varrer: async () => ({ dimensao: "overworld", raio: 2, pedacos: [], pontos: [], achados: [{ x: 2, y: 64, z: 0, id: "crafting_table", exposto: true }] }),
		abrir: async () => { aberta = true; }, fechar: async () => { aberta = false; },
		janela: async () => {
			const r = sai();
			return { aberta, tipo: aberta ? "crafting" : "", tamanho: aberta ? 10 : 46, itens: [...(r ? [{ espaco: 0, item: r.resultado, quantidade: r.quantidade }] : []), ...[...grade].map(([espaco, v]) => ({ espaco, item: v.item, quantidade: v.n }))] };
		},
		clicar: async (l: number, modo: string, botao = 0) => {
			const r = sai();
			if (l === 0) {
				if (!r) return;
				w.dar([[r.resultado, r.quantidade]]);
				for (const [k, v] of [...grade]) if (--v.n === 0) grade.delete(k);
			} else if (l >= base()) {
				if (mao) { guardar(mao); mao = undefined; return; }
				const p = await noVao(l);
				if (p) { mao = { item: p.item, n: p.quantidade }; w.dar([[p.item, -p.quantidade]]); }
			} else if (modo === "mover") {
				const v = grade.get(l);
				if (v) { guardar(v); grade.delete(l); }
			} else if (mao) {
				const n = botao === 1 ? 1 : mao.n;
				grade.set(l, { item: mao.item, n: (grade.get(l)?.n ?? 0) + n });
				if ((mao.n -= n) === 0) mao = undefined;
			}
		},
	});
	const andou = w.passos;
	const fez = await fazer(ctx);
	return { fez, tem: (i: string) => w.itens.get(i) ?? 0, andou: w.passos - andou };
}
