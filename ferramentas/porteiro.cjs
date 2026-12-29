// Abre um dos programas em TypeScript, mas antes confere o que ele precisa para sequer começar.
// Em JavaScript antigo de propósito: um Node velho não lê os .ts e mostraria só um erro de sintaxe.
//
//   node ferramentas/porteiro.cjs <programa.ts> [opções dele]
"use strict";
var fs = require("fs");
var path = require("path");
var url = require("url");

var raiz = path.join(__dirname, "..");
/** O Golem.cmd usa este código para saber que nem adianta rodar o diagnóstico. */
var NEM_COMECOU = 3;

/** Aberto pelo Golem.exe não há terminal: ele mostra o motivo que ficar neste arquivo. */
function anotar(texto) {
	try {
		if (process.env.GOLEM_ERRO) fs.writeFileSync(process.env.GOLEM_ERRO, texto);
	} catch (e) { /* O motivo também vai para o terminal. */ }
}
function parar(texto) {
	anotar(texto);
	console.error(texto);
	process.exit(NEM_COMECOU);
}

if (Number(process.versions.node.split(".")[0]) < 24) {
	parar("O Node.js deste computador é o " + process.versions.node + ", e o Golem precisa do 24 ou mais novo.\nBaixe em https://nodejs.org, instale e tente de novo.");
}
if (!fs.existsSync(path.join(raiz, "node_modules", "@golem")) || !fs.existsSync(path.join(raiz, "node_modules", "@anthropic-ai", "sdk"))) {
	parar("Faltam as peças do programa. Abra um terminal nesta pasta, rode o comando abaixo e tente de novo:\n\n  npm install\n");
}
var programa = path.resolve(process.argv[2]);
process.argv.splice(1, 2, programa);
import(url.pathToFileURL(programa).href).catch(function (e) {
	// Os programas já explicam os erros esperados em português; a pilha só interessa a quem desenvolve.
	anotar("Parou por causa de um erro: " + (e && e.message ? e.message : e));
	console.error("\nParou por causa de um erro: " + (e && e.message ? e.message : e));
	if (process.env.GOLEM_DETALHES && e && e.stack) console.error(e.stack);
	process.exit(1);
});
