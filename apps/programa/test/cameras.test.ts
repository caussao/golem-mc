import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Cameras, legenda, lerComando, ultimaLinha } from "../src/cameras.ts";

test("só os jogos do projeto viram câmera, e os do programa têm o nome do Golem", () => {
	const java = "C:\\java\\bin\\javaw.exe -Xmx2G @C:\\golem-mc\\mods\\cliente-dev\\build\\loom-cache\\argFiles\\runCliente";
	assert.deepEqual(lerComando(`${java}Mundo12 --username Golem3 --width 640`), { nome: "Mundo12", casa: false });
	assert.deepEqual(lerComando(`${java}Dono --username Dono`), { nome: "Dono", casa: false });
	assert.deepEqual(lerComando(`${java}Casa net.fabricmc.Main --username Golem2 --width 640`), { nome: "Golem2", casa: true });
	assert.equal(lerComando(`${java}Casa x --username Golem --quickPlayMultiplayer 192.168.0.9:50001`)?.endereco, "192.168.0.9:50001");
	assert.deepEqual(lerComando(`${java}Casa`), { nome: "Golem", casa: true });
	assert.equal(lerComando("C:\\java\\bin\\javaw.exe -cp x net.minecraft.client.main.Main --username Golem --accessToken segredo"), undefined);
	assert.equal(lerComando(`${java}Casarao --username Golem`), undefined);
});

test("a legenda é o título da vaga e o fim do diário", async (t) => {
	const pasta = mkdtempSync(join(tmpdir(), "golem-cameras-"));
	t.after(() => rmSync(pasta, { recursive: true, force: true }));
	writeFileSync(join(pasta, "vaga-7.json"), JSON.stringify({ titulo: "árvore 7", diario: "arvore-7.log" }));
	assert.deepEqual(await legenda(pasta, "Mundo7"), { titulo: "árvore 7", linha: "" });
	writeFileSync(join(pasta, "arvore-7.log"), `${"antes\n".repeat(400)}  12.0  indo até a árvore\n`);
	assert.deepEqual(await legenda(pasta, "Mundo7"), { titulo: "árvore 7", linha: "12.0  indo até a árvore" });
	assert.deepEqual(await legenda(pasta, "Mundo8"), { titulo: "Mundo8", linha: "" });
	assert.deepEqual(await legenda(pasta, "Dono"), { titulo: "Dono", linha: "" });
	assert.equal(ultimaLinha('x\n{"passou":true}\n'), "terminou: PASSOU");
	assert.equal(ultimaLinha('x\n{"passou":false}'), "terminou: não passou");
});

test("um endereço de janela inventado nem chega ao ajudante", async () => {
	const c = new Cameras({ raiz: tmpdir() });
	assert.equal(await c.foto("1; sair", 480), undefined);
	assert.equal(await c.foto("12", Number.NaN), undefined);
	await c.fechar();
});
