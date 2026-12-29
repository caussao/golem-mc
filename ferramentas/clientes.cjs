// Abre os jogos de teste direto, sem um Gradle para cada um, e fica de pé enquanto algum estiver aberto.
// Recebe uma lista de { java, opcoes, pasta }. Encerrar este processo com os filhos fecha todos.
"use strict";
var spawn = require("child_process").spawn;

var abertos = 0;
JSON.parse(process.argv[2]).forEach(function (c) {
	abertos++;
	var p = spawn(c.java, c.opcoes, {
		cwd: c.pasta, stdio: ["ignore", "ignore", "inherit"],
		// A janela abre sem tirar o foco do que a pessoa está fazendo.
		env: Object.assign({}, process.env, { SDL_WINDOW_ACTIVATE_WHEN_SHOWN: "0" }),
	});
	var fechou = false;
	var fechar = function () {
		if (fechou) return;
		fechou = true;
		if (--abertos === 0) process.exit(0);
	};
	p.on("exit", fechar);
	p.on("error", function (e) { console.error(e.message); fechar(); });
});
