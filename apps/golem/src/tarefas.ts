import type { Tarefa } from "@golem/cerebro";
import type { Relevo, TipoDeCampo } from "@golem/construcao";
import type { Pos } from "@golem/corpo";
import { abastecer, aliviar, aproveitarViagem, arrumarBaus, cacarBichos, carrego, centro, chegarPerto, type Contexto, distancia, dormirAgora, eNoite, entregaEsperaODia, entregar, explorar, Falha, faltaParaNoite, ficaComigo, fornadas, guardarTudo, Interrompida, irAoLugar, irPara, irParaACama, noPlano, novaExpedicao, olharTerreno, procurar, prontoParaDeitar, QUASE_CHEIA, servicoEsperaODia, tenho, viajar } from "@golem/habilidades";
import type { Tipo } from "@golem/memoria";
import { type Pedido, SemPlano } from "@golem/planejador";
import { abastecerDaFamilia, COMIDA, equipar, mudar, renderAteClarear, TORA } from "./comum.ts";
import { daCorQueHouver, qualquerCor } from "./cores.ts";
import type { Andamento, Dono } from "./fila.ts";
import { acharDestino } from "./lugares.ts";
import { madeiraDaRegiao } from "./obras.ts";
import { acharLugarComum, comArtigo, nomeDaObra, nomeEmPortugues } from "./nomes.ts";

const ESPERA_ESCURECER = 3 * 60_000;
const DA_LAVOURA = /^(?:bread|baked_potato)$/;

/** `esperando`: só falta o que ainda está na fornalha. */
export type Avanco = "pronto" | "andou" | "esperando";

export function descreverTarefa(t: Tarefa): string {
	const n = (item: string, q?: number) => nomeEmPortugues(item, q);
	switch (t.tipo) {
		case "obter": return `${t.modo === "ter" ? "ter" : "conseguir"} ${t.quantidade} ${qualquerCor(t) ? n(t.item, t.quantidade).replace(/ branc[ao]s?$/, "") : n(t.item, t.quantidade)}${t.entregar ? " e entregar" : ""}`;
		case "entregar": return `entregar ${t.quantidade ?? "todo o estoque de"} ${n(t.item, t.quantidade)}`;
		case "ir": return `ir até ${n(t.lugar)}`;
		case "cacar": return `caçar ${t.quantidade} ${n(t.bicho, t.quantidade)}`;
		case "explorar": return t.procurar ? `procurar ${n(t.procurar)}` : "explorar";
		case "guardar": return `guardar as coisas no baú${t.menos ? `, menos ${t.menos.map((i) => nomeEmPortugues(i)).join(", ")}` : ""}`;
		case "dormir": return "dormir";
		case "vir": return t.seguir ? "seguir você" : "voltar até você";
		case "cuidar": return { plantacao: "cuidar da plantação", bosque: "cuidar do bosque", cercado: "cuidar dos bichos", mina: t.aumentar ? "aumentar a mina" : "trabalhar na mina" }[t.de];
		case "construir":
			if (t.pedido.terreno) return `${t.pedido.terreno === "luz" ? "iluminar" : "aplainar o terreno"}${t.pedido.largura ? ` ${t.pedido.largura} por ${t.pedido.fundo ?? t.pedido.largura}` : ""}${t.onde ? ` em volta de ${t.onde}` : ""}`;
			return `construir ${comArtigo(nomeDaObra(t.pedido)).replace(/^o /, "um ").replace(/^a /, "uma ")}${t.pedido.tamanho ? ` ${{ pequena: "pequena", media: "média", grande: "grande" }[t.pedido.tamanho]}` : ""}${t.pedido.lugar ? { agua: " na beira da água", alto: " no alto de um morro" }[t.pedido.lugar] : ""}${t.onde ? ` em ${t.onde}` : ""}`;
		case "reparar": return `consertar ${t.nome ?? "a obra"}`;
		case "abastecer": return `juntar ${t.quantidade} ${t.item === COMIDA ? "comidas" : t.item === "white_bed" ? (t.quantidade === 1 ? "cama" : "camas") : n(t.item, t.quantidade)} para a equipe`;
		case "arrumar": return "arrumar os baús da equipe";
		case "equipar": return t.pronta ? "me mudar para a minha casa" : "me equipar";
		case "olhar": return "olhar o terreno";
	}
}

/** Daqui para cima, o baú que falta se faz lá, e não onde ele estiver. */
const LONGE_DOS_BAUS = 32;
/** Uma dessas ele usa: quem pede quer outra, e não a dele. */
const DE_USO = /_(pickaxe|axe|shovel|hoe|sword|spear|helmet|chestplate|leggings|boots|bed)$|^(shield|bow|crossbow|bucket|shears|fishing_rod|flint_and_steel)$/;
const BIOMA = /plains|forest|taiga|desert|jungle|savanna|swamp|badlands|ocean|river|beach|peaks|slopes|grove|meadow|birch|tundra/;
const tipoDe = (chave: string): Tipo =>
	/_ore$|_log$|^(sugar_cane|pumpkin|melon|bamboo|clay|sweet_berry_bush)$/.test(chave) ? "recurso" : BIOMA.test(chave) ? "bioma"
		: /^(vila|masmorra|camara_de_desafio|portal_do_nether|fortaleza)$/.test(chave) ? "estrutura" : "mob";

export interface Meios {
	/** Um passo do planejador rumo ao pedido. */
	avancar(pedido: Pedido): Promise<Avanco>;
	salvar(): void;
	/** O próximo pedaço da construção. Só existe para pedido de dono. */
	obra?(): Promise<Avanco>;
	/** Como `avancar`, sem contar com o que já está nos baús. Só para tarefa da equipe. */
	juntar?(pedido: Pedido): Promise<Avanco>;
	/** Longe e sem mais nada a fazer ali: volta pelo atalho até perto destes baús. */
	/** `desde`: a partir de quantos blocos da cama vale. */
	paraCasa?(destino: Pos | undefined, desde?: number): Promise<void>;
	/** Recebe o terreno que o chefe pediu para olhar. */
	guardarRelevo?(r: Relevo): Promise<void>;
	/** Um pouco do serviço numa plantação, num cercado ou numa mina que já existe. */
	cuidar?(de: TipoDeCampo, onde?: Pos): Promise<Avanco>;
}

/** Serviço da equipe a céu aberto, de noite e sem a armadura inteira: espera o sol, venha a ordem de onde vier. */
async function deSuperficieANoite(ctx: Contexto, tarefa: Tarefa): Promise<boolean> {
	switch (tarefa.tipo) {
		case "arrumar": return entregaEsperaODia(ctx, tarefa.baus);
		case "olhar": return servicoEsperaODia(ctx, [tarefa.centro]);
		case "cuidar": return tarefa.de !== "mina" && servicoEsperaODia(ctx);
		case "reparar": return servicoEsperaODia(ctx);
		default: return false;
	}
}

/** Faz o próximo pedaço da tarefa. O que já foi feito fica em `t`, gravado antes de seguir. */
export async function fazerTarefa(ctx: Contexto, t: Andamento, autor: Dono | undefined, meios: Meios): Promise<Avanco> {
	const { tarefa } = t;
	if (await deSuperficieANoite(ctx, tarefa)) return renderAteClarear(ctx, undefined, meios);
	switch (tarefa.tipo) {
		case "obter": {
			const cor = qualquerCor(tarefa) ? await daCorQueHouver(ctx, tarefa.item) : undefined;
			if (t.meta === undefined) {
				const tem = cor?.total ?? (await tenho(ctx)).get(tarefa.item) ?? 0;
				// "Me traz 5 pães" vale com os que já estão na mochila; "pega 5" é a mais.
				const doEstoque = tarefa.modo === "ter" || (tarefa.entregar && !DE_USO.test(tarefa.item));
				// O que já está no fogo tem dono: não conta como feito para este pedido.
				const noFogo = fornadas(ctx).reduce((s, f) => s + (f.item === tarefa.item ? f.quantidade : 0), 0);
				t.meta = tarefa.quantidade + (doEstoque ? 0 : tem + noFogo);
				meios.salvar();
			}
			if (!t.entregando) {
				const r = !cor ? await meios.avancar({ tipo: "ter", item: tarefa.item, quantidade: t.meta })
					: cor.total >= t.meta ? "pronto" : await meios.avancar({ tipo: "ter", item: cor.item, quantidade: t.meta - cor.outras });
				if (r !== "pronto" || !tarefa.entregar || !autor) return r;
				t.entregando = true;
				meios.salvar();
			}
			// Leva a cor de que ele tem mais; a branca é só o nome do pedido.
			const levado = cor && ((await tenho(ctx)).get(tarefa.item) ?? 0) === 0 ? [...await tenho(ctx)].filter(([i, q]) => q > 0 && i.endsWith(tarefa.item.slice(5))).sort((a, b) => b[1] - a[1])[0]?.[0] : undefined;
			return levar(ctx, t, autor!, levado ?? tarefa.item, tarefa.quantidade, meios);
		}
		case "entregar":
			if (!autor) throw new Falha("não há a quem entregar");
			return levar(ctx, t, autor, tarefa.item, tarefa.quantidade, meios);
		case "ir": {
			const e = await ctx.corpo.estado();
			const onde = acharDestino(ctx, tarefa.lugar, e);
			if (!onde) throw new Falha(`não sei onde fica ${nomeEmPortugues(tarefa.lugar)}`);
			await irAoLugar(ctx, onde);
			return "pronto";
		}
		case "cacar": {
			const falta = tarefa.quantidade - (t.feito ?? 0);
			if (falta > 0) {
				t.feito = (t.feito ?? 0) + await cacarBichos(ctx, tarefa.bicho, 1);
				meios.salvar();
			}
			return t.feito! >= tarefa.quantidade ? "pronto" : "andou";
		}
		case "explorar": {
			if (tarefa.procurar) {
				const chave = acharLugarComum(tarefa.procurar) ?? tarefa.procurar;
				const chaves = chave.endsWith("_ore") ? [chave, `deepslate_${chave}`] : [chave];
				await procurar(ctx, chaves, tipoDe(chave));
				return "pronto";
			}
			await explorar(ctx);
			t.feito = (t.feito ?? 0) + 1;
			meios.salvar();
			return t.feito >= 4 ? "pronto" : "andou";
		}
		case "guardar": await guardarTudo(ctx, (i) => (tarefa.menos?.includes(i) ? Infinity : ficaComigo(i))); return "pronto";
		case "dormir": {
			// O chefe só chama os outros depois que este passo termina: as camas estão armadas, e ele, ao lado da sua.
			// Já ao lado dela também é um passo: calado, ele dormia sozinho e ninguém era chamado.
			if (tarefa.lugar && (!t.feito || !(await prontoParaDeitar(ctx, tarefa.lugar)))) {
				const minha = ctx.memoria.guardado<Pos | null>("cama");
				// Para a própria cama, no escuro, até quarenta blocos a pé são perigosos. E quem leva a cama que falta e já dorme
				// no dormitório não atravessa cem blocos de montanha com a equipe toda à espera dele.
				const guia = tarefa.lugar.armar.length > 0;
				if (!tarefa.lugar.junto && minha && distancia(minha, tarefa.lugar.cama) < (guia ? 16 : 1.5) && (guia || eNoite(ctx) === true)) await meios.paraCasa?.(minha, 32);
				await irParaACama(ctx, tarefa.lugar);
				t.feito = 1;
				meios.salvar();
				return "andou";
			}
			// Cada um para a sua, de noite: um que atravessa o escuro a pé e se fecha no caminho acorda os outros três.
			if (!tarefa.lugar && eNoite(ctx) === true) await meios.paraCasa?.(ctx.memoria.guardado<Pos | null>("cama") ?? undefined, 32);
			// Chamado pouco antes de escurecer: vai para o lado da cama e espera ali.
			const cama = ctx.memoria.guardado<Pos | null>("cama"), falta = faltaParaNoite(ctx) ?? Infinity;
			const espera = eNoite(ctx) === false && falta < ESPERA_ESCURECER;
			if (!espera || !cama || distancia(cama, await ctx.corpo.estado()) > 4) await dormirAgora(ctx, { ficar: true });
			if (!espera || !cama) return "pronto";
			if (eNoite(ctx) === false) await ctx.respirar(Math.min(falta + 2000, 5000));
			return "andou";
		}
		case "vir":
			if (!autor) throw new Falha("não há até quem voltar");
			await chegarPerto(ctx, autor);
			return "pronto";
		case "abastecer": {
			if (!meios.juntar) throw new Falha("só o chefe pede para abastecer o estoque");
			if (tarefa.item === TORA) {
				// Escolhida uma vez só: ao andar, a mais perto muda, e ele acabaria com um pouco de cada.
				const e = await ctx.corpo.estado();
				tarefa.item = `${await madeiraDaRegiao(ctx, e, e.dimensao)}_log`;
				meios.salvar();
			}
			if (!t.aliviou && !t.entregando && !(await entregaEsperaODia(ctx, tarefa.baus))) {
				t.aliviou = true;
				meios.salvar();
				// Lã e tábua viram cama; comida, crua ou pronta, já fica com ele.
				const serve = (i: string) => i === tarefa.item || (tarefa.item === "white_bed" && /_(?:wool|bed|planks)$/.test(i));
				await aliviar(ctx, tarefa.baus, serve).catch((x) => { if (!(x instanceof Falha)) throw x; ctx.registrar(`não esvaziei a mochila: ${x.message}`); });
			}
			// Pão pronto não se acha andando: o trigo dele vem de baú, lavoura e feno, e quem junta comida sabe disso.
			const plantado = DA_LAVOURA.test(tarefa.item);
			if (tarefa.longe && !plantado && !t.entregando && !t.viagem?.chegou && await viajar(ctx, tarefa.item, t.viagem ??= novaExpedicao(), meios.salvar) === "andou") return "andou";
			if (tarefa.item === COMIDA || tarefa.item === "white_bed") return abastecerDaFamilia(ctx, t, tarefa.item, tarefa.quantidade, tarefa.baus, meios);
			if (!t.entregando) {
				// O que sobrou de uma viagem que ficou pela metade conta: só não vai o que ele leva sempre.
				t.meta ??= tarefa.quantidade + Math.min((await tenho(ctx)).get(tarefa.item) ?? 0, carrego(tarefa.item));
				meios.salvar();
				const r = await meios.juntar({ tipo: "ter", item: tarefa.item, quantidade: t.meta }).catch(async (x) => {
					if (plantado && x instanceof SemPlano) {
						ctx.registrar(`não tenho com que fazer ${nomeEmPortugues(tarefa.item, tarefa.quantidade)}: junto trigo ou outra comida que renda o mesmo`);
						tarefa.item = COMIDA;
						delete tarefa.longe;
						delete t.meta;
						return "andou" as const;
					}
					// Não acha o resto, mas já tem boa parte: entrega. Na mochila dele, o próximo começaria do zero.
					const juntou = ((await tenho(ctx)).get(tarefa.item) ?? 0) - (t.meta! - tarefa.quantidade);
					if (!(x instanceof Falha || x instanceof SemPlano) || juntou * 2 < tarefa.quantidade) throw x;
					ctx.registrar(`entrego ${juntou} de ${tarefa.quantidade} ${tarefa.item}: ${x.message}`);
					return "pronto" as const;
				});
				if (r !== "pronto") {
					meios.salvar();
					return r;
				}
				t.entregando = true;
				meios.salvar();
			}
			// Antes de voltar: uma viagem só para tudo o que há por aqui.
			const extra = tarefa.tambem?.[t.extras ?? 0];
			if (extra && (await ctx.corpo.inventario()).length < QUASE_CHEIA) {
				t.extras = (t.extras ?? 0) + 1;
				meios.salvar();
				await aproveitarViagem(ctx, extra.item, extra.quantidade);
				return "andou";
			}
			if (await entregaEsperaODia(ctx, tarefa.baus)) return renderAteClarear(ctx, tarefa.item, meios);
			await meios.paraCasa?.(tarefa.baus[0]);
			// Se morreu no caminho, entrega o que ainda tiver.
			if (await abastecer(ctx, tarefa.item, tarefa.quantidade, tarefa.baus) === "pronto") {
				if (tarefa.tambem?.length) await aliviar(ctx, tarefa.baus, () => false, 1);
				return "pronto";
			}
			const r = await meios.juntar({ tipo: "ter", item: "chest", quantidade: 1 });
			return r === "pronto" ? "andou" : r;
		}
		case "arrumar": {
			// Com o baú por fazer, a mochila não se esvazia de novo: as tábuas dele voltariam ao estoque, e ele as pegaria outra vez, sem fim.
			if (!t.faltaBau) {
				const arrumou = tarefa.soEsvaziar ? await esvaziar(ctx, tarefa.baus) : await arrumarBaus(ctx, tarefa.baus);
				if (arrumou !== "falta-bau") return arrumou;
				t.faltaBau = true;
				meios.salvar();
			}
			// A madeira, a bancada e o lugar do baú estão lá: no meio de um lago ele não tinha onde pôr nem a bancada.
			const [la] = tarefa.baus, longe = la ? noPlano(la, await ctx.corpo.estado()) : 0;
			if (la && longe > LONGE_DOS_BAUS) {
				await meios.paraCasa?.(la);
				await irPara(ctx, centro(la), { alcance: 4, prazo: 60 + longe });
				return "andou";
			}
			const r = await meios.avancar({ tipo: "ter", item: "chest", quantidade: 1 });
			if (r !== "pronto") return r;
			delete t.faltaBau;
			meios.salvar();
			return "andou";
		}
		case "equipar":
			if (!tarefa.pronta) return equipar(ctx, tarefa.itens, tarefa.camas, meios);
			return mudar(ctx, tarefa.camas[0]!, tarefa.rumo, meios);
		case "olhar": {
			const relevo = await olharTerreno(ctx, tarefa.centro, tarefa.raio);
			await meios.guardarRelevo?.(relevo);
			return "pronto";
		}
		case "cuidar":
			if (!meios.cuidar) throw new Falha("não tenho plantação nem cercado");
			return meios.cuidar(tarefa.de, tarefa.onde);
		case "construir":
		case "reparar":
			if (!meios.obra) throw new Falha("só construo quando um dono pede");
			return meios.obra();
	}
}

/** De onde estiver, leva aos baús da equipe o que não é de uso dele. */
async function esvaziar(ctx: Contexto, baus: readonly Pos[]): Promise<"pronto" | "falta-bau"> {
	const e = await ctx.corpo.estado();
	const [perto] = [...baus].sort((a, b) => distancia(a, e) - distancia(b, e));
	if (!perto) return "pronto";
	if (distancia(perto, e) > 8) await irPara(ctx, centro(perto), { alcance: 4, prazo: 60 + distancia(perto, e) });
	return aliviar(ctx, baus, () => false, 1);
}

async function levar(ctx: Contexto, t: Andamento, autor: Dono, item: string, quantidade: number | undefined, meios: Meios): Promise<Avanco> {
	const conta = async () => (await tenho(ctx)).get(item) ?? 0;
	const tem = await conta();
	if (t.levava !== undefined) t.feito = (t.feito ?? 0) + Math.max(0, t.levava - tem);
	const falta = quantidade === undefined ? undefined : quantidade - (t.feito ?? 0);
	if (falta !== undefined && falta <= 0) {
		delete t.levava;
		return "pronto";
	}
	t.levava = tem;
	meios.salvar();
	let foi: number;
	try {
		foi = await entregar(ctx, autor, item, falta);
	} catch (e) {
		if (e instanceof Falha || e instanceof Interrompida) delete t.levava;
		// "Tudo o que tiver" acaba quando não sobra nada.
		if (falta === undefined && t.feito && e instanceof Falha) return "pronto";
		throw e;
	}
	t.feito = (t.feito ?? 0) + foi;
	delete t.levava;
	meios.salvar();
	// Interrompido no meio, ele devolve o que já saiu: é aqui que a ordem de parar volta a valer.
	await ctx.respirar(0);
	return falta === undefined || foi >= falta ? "pronto" : "andou";
}
