import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type ConfigIA, lerConfigIA, lerUso } from "@golem/cerebro";
import { chamarPorta } from "../../golem/src/cliente.ts";
import type { ArquivoDaPorta } from "../../golem/src/porta.ts";
import { type Casa, mudarModo } from "./casa.ts";
import { CHAVE, escreverConfig, type IA, iaDoGolem, lerIA, nomeValido, salvarEscolhas } from "./configuracao.ts";
import { arquivosDeUso, type De, gastos, type Periodo } from "./gastos.ts";
import { acesso, guardarChave, temChave, testar } from "./ia.ts";
import type { Acoes } from "./tela.ts";

const valoresDe = ({ modelos, esforco, prazos, tetos }: ConfigIA) => ({ modelos, esforco, prazos, tetos });

/** O que a janela pode pedir. `abrir` mostra um endereço em outra janela; `chave` só muda nos testes. */
export function montarAcoes(casa: Casa, abrir: (url: string) => void, chave = CHAVE): Acoes {
	const { dados } = casa.pastas;
	const salvarIA = (ia: IA) => {
		if (!casa.propria) throw new Error("o seu data/golem.json foi escrito à mão, e eu não mexo nele: mude o campo \"ia\" lá");
		const e = { ...casa.escolhas, ia };
		// O arquivo do Golem só existe depois do nome. Ligar escreve o que faltar.
		if (e.dono === undefined) salvarEscolhas(dados, e);
		else escreverConfig(casa.pastas, { ...e, dono: e.dono }, chave);
	};
	/** O campo "ia" que uma pessoa escreveu. Sem ele, o Golem não usa a IA. */
	const iaDaPessoa = () => {
		const { ia } = JSON.parse(readFileSync(join(dados, "golem.json"), "utf8")) as { ia?: unknown };
		return lerConfigIA(ia ?? { ligada: false });
	};
	return {
		"GET /estado": async () => {
			const { dono, ia } = casa.escolhas;
			return { ...await casa.estado(), dono, eula: casa.eula, java: casa.java !== undefined, comIA: casa.propria ? ia.escolha !== "desligada" : iaDaPessoa().ligada };
		},
		"POST /dono": ({ nome }) => {
			if (!nomeValido(nome)) throw new Error("o nome do Minecraft tem de 3 a 16 letras, números ou _, e não pode ser Golem");
			if (casa.ocupada) throw new Error("desligue tudo antes de trocar o nome");
			salvarEscolhas(dados, { ...casa.escolhas, dono: nome });
		},
		"POST /eula": ({ aceito }) => {
			if (aceito !== true) throw new Error("sem aceitar, o mundo não abre");
			casa.aceitarEula();
		},
		// Ligar leva minutos: a tela acompanha pelas luzes.
		"POST /ligar": () => { casa.ligar().catch((e) => console.error(e)); },
		"POST /desligar": () => { casa.desligar().catch((e) => console.error(e)); },
		"POST /religar": () => { casa.religarGolem().catch((e) => console.error(e)); },
		"POST /modo": async ({ modo }) => {
			if (modo !== "autonomo" && modo !== "ajudante") throw new Error("o modo é autônomo ou ajudante");
			await mudarModo(casa, modo);
		},
		"POST /pedir": async ({ frase }) => {
			if (typeof frase !== "string" || !frase.trim()) throw new Error("escreva o pedido");
			return chamarPorta(casa.arquivoDaPorta, "POST /pedir", { frase }, 60_000);
		},
		"POST /painel": () => {
			const { endereco, token } = JSON.parse(readFileSync(casa.arquivoDaPorta, "utf8")) as ArquivoDaPorta;
			abrir(`${endereco}/#${token}`);
		},
		"GET /ia": () => {
			if (!casa.propria) {
				const c = iaDaPessoa();
				return { propria: false, ligada: c.ligada, tipo: c.plano ? "plano" : c.servico ? "servico" : "api", valores: valoresDe(c) };
			}
			const { ia } = casa.escolhas;
			// Da chave, só que ela existe.
			return { propria: true, ia, valores: valoresDe(iaDoGolem({ ...ia, escolha: "plano" }, chave).config), chave: temChave(chave) };
		},
		"GET /ia/acesso": async () => {
			const chegar = (c: ConfigIA) => acesso(c).then((a) => (a.ok ? { ok: true } : { ok: false, motivo: a.detalhe }));
			if (!casa.propria) {
				const c = iaDaPessoa();
				return { api: c.ligada ? await chegar(c) : { ok: false, motivo: "desligada" } };
			}
			const { ia } = casa.escolhas;
			const [plano, servico] = await Promise.all([
				chegar(iaDoGolem({ ...ia, escolha: "plano" }, chave).config),
				!ia.servico ? { ok: false, motivo: "falta preencher" } : !temChave(chave) ? { ok: false, motivo: "falta a chave" } : chegar(iaDoGolem({ ...ia, escolha: "servico" }, chave).config),
			]);
			return { plano, servico };
		},
		"POST /ia": ({ ia }) => salvarIA(lerIA(ia)),
		"POST /ia/chave": ({ chave: nova }) => guardarChave(nova, chave),
		"POST /ia/testar": ({ ia }) => testar(casa.propria ? iaDoGolem(lerIA(ia), chave).config : iaDaPessoa(), { dados, jar: casa.jar }),
		// Sem as frases do botão Testar, que não são do Golem.
		"GET /decisoes": () => ({ ultimas: lerUso(arquivosDeUso("golem", casa.pastas)[0]!).slice(-12).reverse() }),
		"GET /gastos": ({ de, periodo }) => {
			if ((de !== "golem" && de !== "testes") || !["hoje", "semana", "tudo"].includes(periodo as string)) throw new Error("período desconhecido");
			return gastos(de as De, periodo as Periodo, casa.pastas);
		},
	};
}
