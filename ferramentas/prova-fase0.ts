/**
 * Roda a prova da fase 0 sozinha: servidor descartável em 127.0.0.1 e dois clientes de
 * desenvolvimento do Fabric, "Golem" e "Dono". Não usa contas nem toca no servidor de verdade.
 *
 *   npm run prova:fase0
 */
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { provar } from "../apps/golem/src/sonda.ts";
import { abrirClientes, desligar, esperarNoMundo, fechar, prepararCliente, TESTE, uuidOffline } from "./jogo-de-teste.ts";
import { ligar, preparar, SERVIDOR_REAL } from "./servidor.ts";

const SERVIDOR = join(TESTE, "servidor");
const guard: string[] = [];
let clientes: ChildProcess | undefined;
let servidor: ChildProcess | undefined;
try {
	await rm(join(SERVIDOR, "world"), { recursive: true, force: true });
	await preparar({
		pasta: SERVIDOR,
		golems: [uuidOffline("Golem")],
		propriedades: {
			...SERVIDOR_REAL.propriedades,
			"online-mode": "false",
			"white-list": "false",
			"enforce-whitelist": "false",
			"server-port": "25590",
			"level-type": "minecraft\\:flat",
			difficulty: "peaceful",
		},
	});
	const eula = join(SERVIDOR_REAL.pasta, "eula.txt");
	if (existsSync(eula)) await copyFile(eula, join(SERVIDOR, "eula.txt"));
	const golem = await prepararCliente(join(TESTE, "golem"), 25610);
	const dono = await prepararCliente(join(TESTE, "dono"), 25611);

	servidor = await ligar(SERVIDOR, (linha) => { if (/NEGADO|PERMITIDO/.test(linha)) guard.push(linha); });
	console.log("servidor de teste pronto; abrindo os dois clientes");
	clientes = abrirClientes(["Golem", "Dono"]);
	await Promise.all([esperarNoMundo(golem, "Golem", clientes), esperarNoMundo(dono, "Dono", clientes)]);
	const console_ = (c: string) => servidor!.stdin!.write(`${c}\n`);
	console_("give Golem minecraft:dirt 5");
	console_("tp Dono 15.5 -60 0.5");
	console_("tp Golem 0.5 -60 0.5");
	await esperar(3_000);

	await provar({
		ponte: golem,
		golem: "Golem",
		dono: "Dono",
		donoUuid: uuidOffline("Dono"),
		prazoChatMs: 15_000,
		registrar: (l) => console.log(l),
		aoPedir: async (pedido) => {
			if (pedido === "tp") {
				console_("tp Golem 200.5 -60 0.5");
				await esperar(3_000);
			}
			await dono.chamar("chat.send", { message: `@golem ${pedido}` });
		},
	});
	console.log(`\nNo servidor: ${guard.filter((l) => l.includes("PERMITIDO")).length} permitidos, ${guard.filter((l) => l.includes("NEGADO")).length} negados`);
	console.log("Fase 0 aprovada com clientes de desenvolvimento.");
} catch (erro) {
	console.error("\nFALHOU:", erro instanceof Error ? erro.message : erro);
	for (const l of guard) console.error(l);
	process.exitCode = 1;
} finally {
	if (clientes) fechar(clientes);
	await desligar(servidor);
}
