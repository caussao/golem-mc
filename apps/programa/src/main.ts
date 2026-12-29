/**
 * O programa do Golem: uma janela para ligar tudo, pedir coisas, escolher a IA e ver os gastos.
 *
 *   npm run programa                                  o mesmo que abrir o Golem.exe
 *   npm run programa -- --sem-janela                  só mostra o endereço
 *   npm run programa -- --dados pasta --casa pasta    outra configuração e outro mundo, para testes
 */
import { rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import { chamarPorta, SemContato } from "../../golem/src/cliente.ts";
import { travar } from "../../golem/src/trava.ts";
import { icone } from "../../../ferramentas/atalho.ts";
import { montarAcoes } from "./acoes.ts";
import { Cameras } from "./cameras.ts";
import { Casa } from "./casa.ts";
import { gravar } from "./configuracao.ts";
import { abrirJanela } from "./janela.ts";
import { OuvinteDaLan } from "./lan.ts";
import { abrirTela } from "./tela.ts";

const RAIZ = join(import.meta.dirname, "../../..");
const PORTA = 25690;
/** Sem janela e sem nada ligado por este tempo, o programa se encerra. */
const SOZINHO_MS = 20_000;
/** A primeira janela pode demorar mais que isso em um computador ocupado. */
const PRIMEIRA_JANELA_MS = 60_000;

const { values } = parseArgs({ options: {
	dados: { type: "string", default: join(RAIZ, "data") }, casa: { type: "string", default: join(RAIZ, "run", "casa") },
	"sem-janela": { type: "boolean", default: false },
} });
const dados = resolve(values.dados);
const arquivo = join(dados, "programa-porta.json");

const soltar = travar(join(dados, "programa.trava"));
if (!soltar) {
	// O outro pode ainda estar abrindo.
	for (let vez = 0; ; vez++) {
		try {
			await chamarPorta(arquivo, "POST /janela", {});
			break;
		} catch (e) {
			if (!(e instanceof SemContato) || vez === 20) throw new Error("o programa do Golem já está aberto, mas não respondeu");
			await esperar(500);
		}
	}
	process.exit(0);
}

// Aberto com dois cliques, ele pode não receber as pastas em que o Node e o Claude Code ficam.
process.env.PATH = [process.env.PATH, dirname(process.execPath), join(homedir(), ".local", "bin")].filter(Boolean).join(delimiter);

const casa = new Casa({ raiz: RAIZ, dados, casa: resolve(values.casa) });
const cameras = new Cameras({ raiz: RAIZ });
const lan = new OuvinteDaLan();
const perfil = join(dados, "janela");
const abrir = (url: string) => abrirJanela(url, perfil);
const mostrar = () => abrir(`${tela.endereco}/#${tela.token}`);
const tela = await abrirTela({ ...montarAcoes(casa, { cameras, lan }, abrir), "POST /janela": () => mostrar() }, PORTA, casa.conversa.anteriores);
casa.avisos((a) => tela.avisar(a));
if (process.platform === "win32" && !values["sem-janela"]) {
	const desenho = join(dados, "golem.ico");
	writeFileSync(desenho, icone());
	cameras.vestir(desenho, perfil);
}
gravar(arquivo, JSON.stringify({ endereco: tela.endereco, token: tela.token }));

let saindo = false;
async function sair(): Promise<void> {
	if (saindo) return;
	saindo = true;
	lan.fechar();
	await casa.desligar();
	await cameras.fechar();
	rmSync(arquivo, { force: true });
	await tela.fechar();
	soltar!();
	process.exit(0);
}
process.on("SIGINT", () => void sair());
process.on("SIGTERM", () => void sair());

console.log("Programa do Golem aberto. Ctrl+C salva o mundo, desliga tudo e encerra.");
if (values["sem-janela"]) console.log(`${tela.endereco}/#${tela.token}`);
else mostrar();

let sozinhoDesde = Date.now() + PRIMEIRA_JANELA_MS - SOZINHO_MS;
setInterval(() => {
	if (tela.janelas() > 0 || casa.ocupada) sozinhoDesde = Date.now();
	else if (Date.now() - sozinhoDesde > SOZINHO_MS && !values["sem-janela"]) void sair();
}, 1000);
