import assert from "node:assert/strict";
import { test } from "node:test";
import {
	acrescentar, acrescentarDormitorio, alongarRua, areaDaVila, bausDoProjeto, chaoDoLote, colunaEm, comEstacao, deFrente, completar, deslocarBau, descreverVila, dormitorioPronto, ESTILOS, estadoDaMetade, gerar, girar, idDe, itemDe, juntarRelevos, lerEstado, type Lote, lugaresDasCamas, lugaresDoEstoque, metadePrincipal, mudarEstilo, outraMetade, PASSO, type PedidoDeObra, planejarVila, pontasDaRua, projetoDoDormitorio, plantaDoEstilo, raioDaVila, type Relevo, seAtrapalham, suavizar, TAMANHOS,
	tirar, trocar, vagasDeBau, vagasDeCama, validar, type Vila, VilaInviavel, voltaDoLote,
} from "../src/index.ts";
import { Cena, escurosEm } from "../src/luz.ts";

function relevo(raio: number, y: (x: number, z: number) => number, ruim: (x: number, z: number) => boolean = () => false): Relevo {
	const lado = raio * 2 + 1;
	const r: Relevo = { x: -raio, z: -raio, largura: lado, fundo: lado, colunas: [] };
	for (let z = -raio; z <= raio; z++) for (let x = -raio; x <= raio; x++) r.colunas.push({ y: y(x, z), ruim: ruim(x, z), arvore: 0 });
	return r;
}
const seis: PedidoDeObra[] = ["cabana", "campo", "pedra", "cabana", "campo", "pedra"].map((estilo) => ({ estilo } as PedidoDeObra));
const pedido = (casas: PedidoDeObra[] = seis) => ({ centro: { x: 0, y: 64, z: 0 }, dimensao: "overworld", casas, madeira: "spruce" });
const morro = (x: number, z: number) => 64 + Math.round(3 * Math.sin(x / 14) + 2 * Math.cos(z / 17));
const casas = (v: Vila) => v.lotes.filter((l) => l.tipo === "casa" && !l.dormitorio);
const distantes = (a: Lote, b: Lote) => Math.max(a.area.x - b.area.x - b.area.largura, b.area.x - a.area.x - a.area.largura, a.area.z - b.area.z - b.area.fundo, b.area.z - a.area.z - a.area.fundo);

/** O que vale para toda vila, em qualquer terreno. */
function conferirPlano(v: Vila, r: Relevo): void {
	const celulas = new Map<string, number>();
	const calcadas = new Map<string, number>();
	for (const l of v.lotes) {
		for (const [k, y] of Object.entries(l.pisos ?? {})) calcadas.set(k, y);
		if (!l.projeto) continue;
		for (const b of l.projeto.blocos) {
			assert.ok(b.x >= 0 && b.y >= 0 && b.z >= 0 && b.x < l.projeto.tamanho.x && b.y < l.projeto.tamanho.y && b.z < l.projeto.tamanho.z, `${l.nome}: bloco fora do tamanho`);
			const k = `${l.origem!.x + b.x},${l.origem!.y + b.y},${l.origem!.z + b.z}`;
			assert.equal(celulas.get(k), undefined, `${l.nome} e o lote ${celulas.get(k)} disputam ${k}`);
			celulas.set(k, l.id);
			itemDe(b.estado);
		}
	}
	// O pé do poste fica na beirada da rua, ao lado do caminho da porta: ali só não podem disputar a mesma célula.
	const semRua = v.lotes.filter((l) => l.tipo !== "rua");
	for (const a of semRua) for (const b of semRua) if (a.id < b.id) assert.ok(distantes(a, b) >= 1, `${a.nome} encosta em ${b.nome}`);
	for (const l of casas(v)) {
		const { entrada } = l.projeto!;
		const porta = { x: l.origem!.x + entrada.x, z: l.origem!.z + entrada.z };
		const rua = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => calcadas.get(`${porta.x + x!},${porta.z + z!}`)).filter((y) => y !== undefined);
		assert.ok(rua.length > 0, `${l.nome} não chega à rua`);
		assert.ok(rua.some((y) => Math.abs(y - l.origem!.y) <= 1), `${l.nome}: degrau alto demais da rua para a porta`);
	}
	// Anda-se pela rua inteira sem pular dois blocos.
	for (const [k, y] of calcadas) {
		const [x, z] = k.split(",").map(Number);
		for (const v2 of [`${x! + 1},${z}`, `${x},${z! + 1}`]) if (calcadas.has(v2)) assert.ok(Math.abs(calcadas.get(v2)! - y) <= 1, `degrau em ${k}`);
	}
	for (const l of v.lotes) if (l.projeto) assert.equal(chaoDoLote(v, r, l).alturas.length, (l.area.largura + 8) * (l.area.fundo + 8));
}

test("bosque e armazém entram no plano com porta para a rua, e o estoque passa para o armazém quando ele fica pronto", () => {
	const r = relevo(raioDaVila(10), () => 64);
	const v = planejarVila({ ...pedido(), uteis: [{ campo: "bosque" }, { modelo: "armazem" }] }, r);
	conferirPlano(v, r);
	const bosque = v.lotes.find((l) => l.tipo === "bosque")!;
	assert.deepEqual([bosque.nome, bosque.solto, bosque.projeto!.blocos.filter((b) => b.estado === "dirt").length], ["bosque", true, 56], "em chão plano, o maior");
	const armazem = v.lotes.find((l) => l.nome === "armazém")!;
	assert.ok(armazem.projeto!.blocos.some((b) => idDe(b.estado) === "spruce_planks"), "da madeira da vila");
	assert.equal(lugaresDoEstoque(v, r).length, 8, "na praça, enquanto ele não está pronto");
	armazem.estado = "pronto";
	const baus = lugaresDoEstoque(v, r);
	assert.equal(baus.length, 8 + 14, "catorze duplos, cada um contado uma vez");
	const la = (p: { x: number; y: number; z: number }) => armazem.projeto!.blocos.find((b) => b.x === p.x - armazem.origem!.x && b.y === p.y - armazem.origem!.y && b.z === p.z - armazem.origem!.z)!;
	for (const p of baus.slice(0, 14)) {
		assert.match(la(p).estado, /^chest\[.*type=(left|right)/);
		assert.deepEqual([p.armazem, outraMetade(p, la(p).estado)], [true, p.outra]);
		assert.deepEqual(outraMetade(p.outra!, la(p.outra!).estado), { x: p.x, y: p.y, z: p.z }, "um aponta para o outro");
	}
	assert.ok(baus.slice(14).every((p) => !p.armazem && !p.outra));
	mudarEstilo(v, r, { estilo: "pedra" });
	assert.equal(v.lotes.find((l) => l.nome === "armazém"), armazem, "mudar o estilo das casas não o troca");
	const outro = acrescentar(v, r, { campo: "bosque", tamanho: "media" });
	assert.equal(outro.tipo, "bosque");
	conferirPlano(v, r);
});

test("as camas ficam dentro do dormitório: coberto, claro, com porta, cabeceira ao norte e vão livre", () => {
	for (const chao of [() => 64, morro]) {
		const r = relevo(raioDaVila(8), chao);
		const v = planejarVila(pedido(), r);
		const abrigo = v.lotes.find((l) => l.dormitorio)!;
		const { projeto: p, origem: o } = abrigo;
		assert.deepEqual([abrigo.tipo, abrigo.nome, validar(projetoDoDormitorio("spruce"))], ["casa", "dormitório", []], "fechado, com porta e sem ponto escuro");
		assert.ok(casas(v).every((c) => Math.hypot(c.area.x - v.centro.x, c.area.z - v.centro.z) > 0) && Math.hypot(o!.x + p!.entrada.x - v.centro.x, o!.z + p!.entrada.z - v.centro.z) < 30, "junto da praça");
		const camas = lugaresDasCamas(v, r, 8);
		assert.ok(camas.length >= 5, `${camas.length} camas: uma de folga para quatro Golems`);
		const livre = new Set(p!.vazios.map((c) => `${o!.x + c.x},${o!.y + c.y},${o!.z + c.z}`)), teto = new Set(p!.blocos.filter((b) => b.y === 3).map((b) => `${o!.x + b.x},${o!.z + b.z}`));
		const usadas = new Set(camas.flatMap((c) => [`${c.x},${c.z}`, `${c.x},${c.z - 1}`]));
		assert.equal(usadas.size, camas.length * 2);
		for (const c of camas) {
			for (const [dx, dz] of [[0, 0], [0, -1], [1, 0]] as const) for (const y of [0, 1]) assert.ok(livre.has(`${c.x + dx},${c.y + y},${c.z + dz}`) && teto.has(`${c.x + dx},${c.z + dz}`));
			assert.ok(!usadas.has(`${c.x + 1},${c.z}`), "o vão para descer é livre");
		}
		assert.equal(dormitorioPronto(v), false);
		abrigo.estado = "pronto";
		assert.equal(dormitorioPronto(v), true);
		assert.deepEqual(lugaresDasCamas(v, r, 8), camas, "o lugar de cada um não muda");
		assert.throws(() => trocar(v, r, abrigo.id, { estilo: "torre" }), VilaInviavel);
	}
});

test("dormitório virado para qualquer lado: um baú duplo que abre, alcançáveis com todas as camas armadas, e a porta livre", () => {
	for (const giro of [0, 1, 2, 3] as const) {
		const p = girar(projetoDoDormitorio("oak"), giro), camas = vagasDeCama(p), baus = bausDoProjeto(p);
		assert.equal(baus.length, 1);
		assert.ok(baus[0]!.outra, "é duplo");
		assert.ok(camas.length >= 5, `${camas.length} camas no giro ${giro}`);
		const livre = new Set(p.vazios.map((c) => `${c.x},${c.y},${c.z}`)), camada = new Set(camas.flatMap((c) => [`${c.x},${c.z}`, `${c.x},${c.z - 1}`]));
		const porta = p.blocos.find((b) => b.y === 1 && /_door/.test(b.estado))!;
		const fila = [{ x: porta.x, z: porta.z }], visto = new Set([`${porta.x},${porta.z}`]);
		for (const c of fila) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
			const k = `${c.x + dx},${c.z + dz}`;
			assert.ok(c !== fila[0] || !camada.has(k), "cama diante da porta");
			if (visto.has(k) || camada.has(k) || !livre.has(`${c.x + dx},1,${c.z + dz}`) || !livre.has(`${c.x + dx},2,${c.z + dz}`)) continue;
			visto.add(k);
			fila.push({ x: c.x + dx, z: c.z + dz });
		}
		for (const b of [baus[0]!, baus[0]!.outra!]) {
			const emCima = p.blocos.find((o) => o.x === b.x && o.y === 2 && o.z === b.z)?.estado;
			assert.ok(/^(wall_torch|$)/.test(emCima ?? "") && !camada.has(`${b.x},${b.z}`), "em cima só a tocha, que não impede de abrir");
			assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => visto.has(`${b.x + dx!},${b.z + dz!}`)), `baú em ${b.x},${b.z} sem acesso no giro ${giro}`);
		}
	}
});

/** O dormitório de antes: dois baús simples, sem dizer que metade é cada um. */
const deAntes = () => {
	const p = projetoDoDormitorio("oak"), moveis = p.blocos.filter((b) => /^chest|^wall_torch\[facing=north/.test(b.estado) && b.z > 1);
	const novos = [{ x: 1, y: 1, z: 4, estado: "chest[facing=east]" }, { x: 1, y: 2, z: 4, estado: "wall_torch[facing=east]" }, { x: 6, y: 1, z: 4, estado: "chest[facing=west]" }];
	const nome = (c: { x: number; y: number; z: number }) => `${c.x},${c.y},${c.z}`, ocupadas = new Set(novos.map(nome));
	return { ...p, blocos: [...p.blocos.filter((b) => !moveis.includes(b)), ...novos], vazios: [...p.vazios, ...moveis.map(({ x, y, z }) => ({ x, y, z }))].filter((c) => !ocupadas.has(nome(c))) };
};

test("dormitório virado para qualquer lado: cabem mais baús debaixo do teto, sem tapar cama nem caminho, e só se junta quem é par", () => {
	for (const antigo of [false, true]) for (const giro of [0, 1, 2, 3] as const) for (const dormem of antigo ? [4] : [4, 5]) {
		const caso = `${antigo ? "de antes" : "novo"}, giro ${giro}, ${dormem} camas`;
		const p = girar(antigo ? deAntes() : projetoDoDormitorio("oak"), giro), camas = vagasDeCama(p).slice(0, dormem), novos = vagasDeBau(p, dormem), nome = (b: { x: number; z: number }) => `${b.x},${b.z}`;
		assert.equal(camas.length, dormem, caso);
		const metades = (bs: ReturnType<typeof vagasDeBau>) => bs.flatMap((b) => [b, ...(b.outra ? [b.outra] : [])]);
		const doProjeto = bausDoProjeto(p), todas = metades([...novos, ...doProjeto]);
		assert.ok(todas.length >= (dormem === 5 ? 5 : 6), `${todas.length} baús: ${caso}`);
		assert.equal(new Set(todas.map((b) => `${b.x},${b.y},${b.z}`)).size, todas.length, `o mesmo lugar duas vezes: ${caso}`);
		if (antigo) assert.ok([...novos, ...doProjeto].every((b) => !b.outra), "os de antes ficam como estavam");
		else assert.ok(novos.some((b) => b.y === 2 && b.outra), `em cima do duplo cabe outro: ${caso}`);
		const vazio = new Set(p.vazios.map((b) => `${b.x},${b.y},${b.z}`));
		assert.ok(metades(novos).every((b) => vazio.has(`${b.x},${b.y},${b.z}`)), `só onde o projeto deixa vazio: ${caso}`);
		const chao = todas.filter((b) => b.y === 1), baus = new Set(chao.map(nome));
		assert.ok(todas.filter((b) => b.y === 2).every((b) => baus.has(nome(b))), "o de cima fica sobre outro baú");
		// Lado a lado, só as duas metades do mesmo.
		for (const b of [...novos, ...doProjeto].filter((x) => x.y === 1)) for (const m of metades([b])) for (const [dx, dz] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
			const v = nome({ x: m.x + dx, z: m.z + dz });
			assert.ok(!baus.has(v) || metades([b]).some((x) => nome(x) === v), `dois baús se tocam: ${caso}`);
		}
		const cheias = new Set([...baus, ...camas.flatMap((b) => [nome(b), nome({ x: b.x, z: b.z - 1 })])]);
		assert.equal(cheias.size, baus.size + camas.length * 2, "baú em lugar de cama");
		const lados = (k: string) => { const [x, z] = k.split(",").map(Number) as [number, number]; return ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([dx, dz]) => nome({ x: x + dx, z: z + dz })); };
		const porta = p.blocos.find((b) => b.y === 1 && /_door/.test(b.estado))!, visto = new Set([nome(porta)]);
		// Tocha na parede não segura ninguém.
		const cabeca = (k: string) => vazio.has(k.replace(",", ",2,")) || p.blocos.some((b) => b.y === 2 && nome(b) === k && /torch/.test(b.estado));
		for (const k of visto) for (const n of lados(k)) if (vazio.has(n.replace(",", ",1,")) && cabeca(n) && !cheias.has(n)) visto.add(n);
		assert.ok(camas.every((b) => visto.has(nome({ x: b.x + 1, z: b.z }))), `cama sem caminho: ${caso}`);
		if (antigo) continue;
		assert.ok([...baus].every((k) => lados(k).some((n) => visto.has(n))), `baú sem caminho: ${caso}`);
		// Quem chega pela cabeceira, por /tp, já ficou preso entre ela e um baú.
		assert.ok(camas.every((b) => lados(nome({ x: b.x, z: b.z - 1 })).some((n) => visto.has(n))), `cabeceira sem saída: ${caso}`);
		// A frente de cada um está livre, e os dois do par olham para o mesmo lado.
		for (const b of novos) assert.ok(b.frente && metades([b]).every((m) => !baus.has(nome({ x: m.x + PASSO[b.frente!].x, z: m.z + PASSO[b.frente!].z }))), caso);
	}
});

test("o baú duplo gira com a casa e continua um só, sempre pela mesma metade; solto na parede, ele se junta ao vizinho", () => {
	for (const giro of [0, 1, 2, 3] as const) {
		const p = girar(projetoDoDormitorio("oak"), giro), [b] = bausDoProjeto(p), em = (c: { x: number; y: number; z: number }) => p.blocos.find((x) => x.x === c.x && x.y === c.y && x.z === c.z)!.estado;
		assert.deepEqual(outraMetade(b!, em(b!)), b!.outra);
		assert.deepEqual(metadePrincipal(b!.outra!, b!), { x: b!.x, y: b!.y, z: b!.z });
		assert.equal(estadoDaMetade(b!, b!.outra!, b!.frente!), em(b!));
	}
	// Projetos de antes: dois iguais lado a lado, sem `type`, são um. Três fazem um duplo e um simples.
	const fila = (n: number, extra = "") => bausDoProjeto({ blocos: Array.from({ length: n }, (_, x) => ({ x, y: 1, z: 0, estado: `chest[facing=south${extra}]` })) });
	assert.deepEqual(fila(3), [{ x: 0, y: 1, z: 0, outra: { x: 1, y: 1, z: 0 }, frente: "south" }, { x: 2, y: 1, z: 0 }]);
	assert.equal(fila(2, ",type=single").length, 2);
	assert.equal(outraMetade({ x: 0, y: 0, z: 0 }, "oak_slab[type=top]"), undefined);
	assert.deepEqual(deslocarBau(fila(2)[0]!, { x: 10, y: 60, z: -5 }), { x: 10, y: 61, z: -5, outra: { x: 11, y: 61, z: -5 }, frente: "south" });
});

test("o dormitório cabe na primeira tarde: só madeira até fechar, e pouca", () => {
	const p = projetoDoDormitorio("oak"), itens = new Map<string, number>();
	for (const b of p.blocos) { const { item, quantidade } = itemDe(b.estado); itens.set(item, (itens.get(item) ?? 0) + quantidade); }
	assert.deepEqual([...itens.keys()].filter((i) => !/^oak_|^(dirt|chest|torch)$/.test(i)), [], "nem pedra, nem picareta");
	const n = (i: string) => itens.get(i) ?? 0;
	const toras = n("oak_log") + (n("oak_planks") + Math.ceil(n("oak_slab") / 6) * 3 + 6 + n("chest") * 8) / 4;
	assert.ok(toras <= 30, `${toras} toras`);
	assert.ok(n("torch") <= 4, "um carvão só");
});

test("em volta do dormitório quase não há onde monstro nascer: perto da cama ele não deixaria ninguém deitar", () => {
	const p = projetoDoDormitorio("oak"), camas = vagasDeCama(p), M = 12;
	const tam = { x: p.tamanho.x + 2 * M, y: 12, z: p.tamanho.z + 2 * M }, c = new Cena({ x: -M, y: -2, z: -M }, tam);
	for (let x = 0; x < tam.x; x++) for (let z = 0; z < tam.z; z++) for (let y = -2; y < 10; y++) c.por({ x: x - M, y, z: z - M }, y <= 0 ? "grass_block" : "air");
	for (const b of p.blocos) c.por(b, b.estado);
	const escuros = escurosEm(c, { area: { x: -M, z: -M, largura: tam.x, fundo: tam.z } }).filter((e) => camas.some((k) => Math.abs(e.x - k.x) <= 8 && Math.min(Math.abs(e.z - k.z), Math.abs(e.z - k.z + 1)) <= 8));
	assert.ok(escuros.length < 25, `${escuros.length} pontos escuros a oito blocos das camas`);
});

test("entre um lote perto e torto e um plano logo adiante, o dormitório fica no plano", () => {
	// Perto da praça o chão sobe e desce de coluna em coluna; dali em diante é liso.
	const r = relevo(raioDaVila(8), (x, z) => 64 + (Math.hypot(x, z) < 24 && Math.abs(z) > 3 && Math.abs(x) > 3 ? (x + z) & 1 : 0));
	const v = planejarVila(pedido(), r), l = v.lotes.find((o) => o.dormitorio)!;
	const terra = l.alicerce!.length + voltaDoLote(v, r, l).length;
	assert.ok(terra < 25, `${terra} blocos de terra`);
});

test("vila de antes, sem dormitório: ele entra depois; sem ele, as camas vão para uma casa pronta", () => {
	const r = relevo(raioDaVila(8), morro);
	const v = planejarVila(pedido(seis.slice(0, 3)), r);
	assert.ok(!v.lotes.some((l) => l.dormitorio) && dormitorioPronto(v));
	const casa = casas(v)[0]!;
	casa.estado = "pronto";
	for (const c of lugaresDasCamas(v, r, 2)) assert.ok(c.x > casa.area.x && c.z > casa.area.z && c.x < casa.area.x + casa.area.largura && c.z < casa.area.z + casa.area.fundo, "dentro da casa");
	const novo = acrescentarDormitorio(v, r);
	assert.ok(novo.dormitorio && v.lotes.includes(novo));
	conferirPlano(v, r);
});

test("sem dormitório nem casa pronta, as camas ficam em chão plano, fora dos lotes e separadas", () => {
	for (const chao of [() => 64, morro]) {
		const r = relevo(raioDaVila(8), chao);
		const v = planejarVila(pedido(seis.slice(0, 3)), r);
		const camas = lugaresDasCamas(v, r, 8);
		assert.equal(camas.length, 8);
		for (const [i, c] of camas.entries()) {
			for (const [dx, dz] of [[0, 0], [0, -1], [1, 0], [1, -1]] as const) assert.equal(colunaEm(r, c.x + dx, c.z + dz)!.y, c.y - 1);
			for (const l of v.lotes) assert.ok(c.x + 1 < l.area.x || c.x > l.area.x + l.area.largura || c.z < l.area.z || c.z - 1 > l.area.z + l.area.fundo, l.nome);
			for (const o of camas.slice(i + 1)) assert.ok(Math.abs(o.x - c.x) >= 2 || Math.abs(o.z - c.z) >= 3, "sobra o vão para descer");
		}
		for (const c of camas) assert.ok(Math.hypot(c.x - camas[0]!.x, c.z - camas[0]!.z) <= 16, "todas juntas");
	}
});

test("a mina tem lote na rua, e o que ela pode cavar não passa embaixo de casa, rua nem praça", () => {
	const dentro = (c: { x: number; z: number; largura: number; fundo: number }, x: number, z: number) => x >= c.x && x < c.x + c.largura && z >= c.z && z < c.z + c.fundo;
	for (const [n, chao] of [[1, () => 64], [2, morro], [4, () => 64], [6, morro], [8, () => 64]] as const) {
		const r = relevo(raioDaVila(n + 5), chao);
		const v = planejarVila({ ...pedido(Array.from({ length: n }, (_, i) => seis[i % 6]!)), uteis: [{ campo: "bosque" }, { modelo: "armazem" }, { campo: "mina" }] }, r);
		conferirPlano(v, r);
		const mina = v.lotes.find((l) => l.tipo === "mina")!;
		assert.ok(mina, `${n} casas`);
		assert.deepEqual([mina.nome, mina.pedido!.campo, mina.projeto!.estilo], ["mina", "mina", "rustico"]);
		assert.ok(mina.projeto!.blocos.some((b) => idDe(b.estado) === "spruce_planks") && !mina.projeto!.blocos.some((b) => /oak/.test(b.estado)), "da madeira da vila");
		const { projeto, origem, subsolo } = mina;
		const porta = { x: origem!.x + projeto!.entrada.x, z: origem!.z + projeto!.entrada.z };
		assert.ok(v.lotes.some((l) => (l.tipo === "rua" || l.tipo === "praca") && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([x, z]) => l.pisos![`${porta.x + x!},${porta.z + z!}`] !== undefined)), "a porta dá para a rua");
		// A casa inteira, menos o caminho até a rua, fica em cima do que ela pode cavar.
		const boca = projeto!.vazios.filter((p) => p.y === 1 && !projeto!.blocos.some((b) => b.y === 0 && b.x === p.x && b.z === p.z));
		assert.equal(boca.length, 3);
		for (const p of boca) assert.ok(subsolo!.some((c) => dentro(c, origem!.x + p.x, origem!.z + p.z)));
		for (const l of v.lotes) if (l !== mina && !l.solto) for (let x = 0; x < l.area.largura; x++) for (let z = 0; z < l.area.fundo; z++) assert.ok(!subsolo!.some((c) => dentro(c, l.area.x + x, l.area.z + z)), `${l.nome} fica em cima da mina`);
		// Para pedir depois também vale, e as novas casas respeitam a mina que já existe.
		const [a, b] = [acrescentar(v, r, { estilo: "cabana" }), n <= 4 ? acrescentar(v, r, { campo: "mina" }) : undefined];
		for (const l of [a, b]) if (l) assert.ok(!subsolo!.some((c) => c.x < l.area.x + l.area.largura && l.area.x < c.x + c.largura && c.z < l.area.z + l.area.fundo && l.area.z < c.z + c.fundo), l.nome);
		conferirPlano(v, r);
	}
	const r = relevo(raioDaVila(7), () => 64);
	const v = planejarVila({ ...pedido(), uteis: [{ campo: "mina" }] }, r);
	mudarEstilo(v, r, { madeira: "birch" });
	assert.ok(v.lotes.find((l) => l.tipo === "mina")!.projeto!.blocos.every((b) => !/spruce/.test(b.estado)), "a madeira nova chega às toras descascadas também");
});

test("cercados entram no plano com porteira para a rua, com ou sem bicho", () => {
	for (const chao of [() => 64, morro]) {
		const r = relevo(85, chao);
		const v = planejarVila({ ...pedido(), uteis: [{ campo: "cercado", bicho: "cow" }, { campo: "cercado" }, { campo: "bosque" }, { campo: "mina" }] }, r);
		conferirPlano(v, r);
		const currais = v.lotes.filter((l) => l.tipo === "cercado");
		assert.deepEqual(currais.map((l) => [l.nome, l.pedido!.bicho, l.projeto!.tamanho.x]), [["cercado de vacas", "cow", 8], ["cercado", undefined, 8]]);
		const mais = acrescentar(v, r, { campo: "cercado", bicho: "chicken", tamanho: "media" });
		assert.deepEqual([mais.nome, mais.projeto!.tamanho.x], ["cercado de galinhas", 11]);
		conferirPlano(v, r);
		for (const { projeto, origem } of [...currais, mais]) {
			const porta = { x: origem!.x + projeto!.entrada.x, z: origem!.z + projeto!.entrada.z };
			assert.ok(v.lotes.some((l) => l.pisos?.[`${porta.x},${porta.z}`] !== undefined), "a porteira dá para a rua");
			assert.ok(projeto!.blocos.some((b) => idDe(b.estado) === "spruce_fence_gate"), "da madeira da vila");
		}
		mudarEstilo(v, r, { madeira: "birch" });
		assert.ok(currais.every((l) => l.projeto!.blocos.every((b) => !/spruce/.test(b.estado))));
	}
});

test("suavizar nunca deixa degrau maior que um bloco", () => {
	const s = suavizar([64, 64, 70, 64, 60, 60, 61, 75, 75, 64]);
	for (let i = 1; i < s.length; i++) assert.ok(Math.abs(s[i]! - s[i - 1]!) <= 1, s.join(" "));
	assert.deepEqual(suavizar([64, 65, 66, 65]), [64, 65, 66, 65]);
});

test("vila de seis casas no plano: praça, ruas, luz, plantação, e tudo com a porta para a rua", () => {
	const r = relevo(raioDaVila(6), () => 64);
	const v = planejarVila(pedido(), r);
	conferirPlano(v, r);
	assert.equal(casas(v).length, 6);
	assert.equal(v.lotes.filter((l) => l.tipo === "praca").length, 1);
	assert.equal(v.lotes.filter((l) => l.tipo === "plantacao").length, 1);
	assert.ok(v.lotes.filter((l) => l.tipo === "rua").length >= 2);
	const publicos = v.lotes.filter((l) => l.tipo === "rua" || l.tipo === "praca").flatMap((l) => l.projeto!.blocos);
	assert.ok(publicos.filter((b) => idDe(b.estado) === "torch").length >= 8);
	assert.ok(publicos.some((b) => b.estado === "spruce_fence"));
	assert.deepEqual(planejarVila(pedido(), r), v, "o mesmo pedido dá sempre o mesmo plano");
	assert.ok(JSON.stringify(v).length < 1_000_000);
	const estoque = lugaresDoEstoque(v, r);
	assert.equal(estoque.length, 8);
	for (const p of estoque) assert.ok(v.lotes.every((l) => p.x < l.area.x || p.z < l.area.z || p.x >= l.area.x + l.area.largura || p.z >= l.area.z + l.area.fundo));
	const horta = v.lotes.find((l) => l.tipo === "plantacao")!;
	const { origem, projeto } = horta;
	assert.deepEqual([projeto!.tamanho.x, projeto!.tamanho.z, horta.pedido!.campo], [11, 11, "plantacao"]);
	assert.ok(origem!.x >= horta.area.x && origem!.z >= horta.area.z && origem!.x + 11 <= horta.area.x + horta.area.largura && origem!.z + 11 <= horta.area.z + horta.area.fundo);
	// Da porteira até a rua o chão é calçado, sem poste no meio.
	const porta = { x: origem!.x + projeto!.entrada.x, z: origem!.z + projeto!.entrada.z };
	const calcada = v.lotes.filter((l) => l.tipo === "rua" || l.tipo === "praca");
	assert.ok(calcada.some((l) => l.pisos![`${porta.x},${porta.z}`] !== undefined), "a porteira dá para a rua");
	assert.ok(!calcada.some((l) => l.projeto!.blocos.some((b) => /fence/.test(b.estado) && l.origem!.x + b.x === porta.x && l.origem!.z + b.z === porta.z)));
});

test("toda casa tem cama, porta e uma estação de trabalho, e continua boa de morar", () => {
	const v = planejarVila(pedido(["cabana", "campo", "pedra", "moderna", "torre", "deserto"].map((estilo) => ({ estilo } as PedidoDeObra))), relevo(raioDaVila(6), () => 64));
	for (const l of casas(v)) {
		const ids = l.projeto!.blocos.map((b) => idDe(b.estado));
		assert.ok(ids.some((i) => i.endsWith("_bed")), l.nome);
		assert.ok(ids.some((i) => i.endsWith("_door")), l.nome);
		assert.ok(ids.some((i) => /^(composter|barrel|smoker)$/.test(i)), `${l.nome} sem trabalho`);
		const cama = l.projeto!.blocos.filter((b) => idDe(b.estado).endsWith("_bed")).map((b) => lerEstado(b.estado).props.part).sort();
		assert.deepEqual(cama, ["foot", "head"]);
	}
	for (const estilo of ESTILOS) for (const tamanho of TAMANHOS) for (const vez of [0, 1, 2]) {
		const casa = comEstacao(gerar(plantaDoEstilo(completar({ estilo, tamanho }))), vez);
		assert.deepEqual(validar(casa), []);
		assert.ok(casa.blocos.some((b) => /^(composter|barrel|smoker)/.test(b.estado)), `${estilo} ${tamanho}`);
	}
});

test("terreno desigual: casas em alturas diferentes e rua sem degrau alto", () => {
	const r = relevo(raioDaVila(6), morro);
	const v = planejarVila(pedido(), r);
	conferirPlano(v, r);
	assert.ok(new Set(casas(v).map((l) => l.y)).size > 1, "o morro pede alturas diferentes");
	for (const l of casas(v)) for (const a of l.alicerce!) assert.ok(l.origem!.y + a.y > colunaEm(r, l.origem!.x + a.x, l.origem!.z + a.z)!.y);
});

test("desvia de um lago e da casa de alguém", () => {
	const lago = (x: number, z: number) => Math.hypot(x - 14, z - 3) < 9 || (x > -30 && x < -24 && z > 4 && z < 10);
	const r = relevo(raioDaVila(6), () => 64, lago);
	const v = planejarVila(pedido(), r);
	conferirPlano(v, r);
	for (const l of v.lotes) for (let x = 0; x < l.area.largura; x++) for (let z = 0; z < l.area.fundo; z++) assert.ok(!colunaEm(r, l.area.x + x, l.area.z + z)!.ruim, l.nome);
});

test("sem terreno, diz por quê", () => {
	assert.throws(() => planejarVila(pedido(), relevo(40, () => 63, () => true)), VilaInviavel);
	assert.throws(() => planejarVila(pedido([]), relevo(40, () => 63)), VilaInviavel);
});

test("mudar o plano não mexe no que está pronto nem em andamento", () => {
	const r = relevo(raioDaVila(6), morro);
	const v = planejarVila(pedido(), r);
	const [a, b, c, d, e] = casas(v) as [Lote, Lote, Lote, Lote, Lote, Lote];
	a.estado = "pronto";
	b.estado = "fazendo";
	const rua = v.lotes.find((l) => l.tipo === "rua")!;
	rua.estado = "pronto";
	const guardados = structuredClone([a, b, rua]);

	assert.throws(() => tirar(v, r, a.id), /já está pronta/);
	assert.throws(() => trocar(v, r, b.id, { estilo: "torre" }), /sendo erguida/);
	assert.throws(() => tirar(v, r, rua.id), /só casas/);
	assert.throws(() => tirar(v, r, 99), /não há lote/);
	conferirPlano(v, r);

	const nova = trocar(v, r, c.id, { estilo: "torre" });
	assert.equal(nova.id, c.id);
	assert.match(nova.nome, /torre/);
	conferirPlano(v, r);
	tirar(v, r, d.id);
	assert.equal(casas(v).length, 5);
	conferirPlano(v, r);
	const mais = acrescentar(v, r, { estilo: "cabana" });
	assert.ok(mais.id > e.id);
	conferirPlano(v, r);
	const mudadas = mudarEstilo(v, r, { estilo: "campo", madeira: "birch" });
	assert.equal(mudadas.length, 4);
	assert.ok(mudadas.every((l) => l.projeto!.blocos.some((x) => idDe(x.estado) === "birch_planks")));
	conferirPlano(v, r);
	assert.deepEqual([a.id, b.id, rua.id].map((id) => v.lotes.find((l) => l.id === id)), guardados);
	assert.equal(new Set(v.lotes.map((l) => l.id)).size, v.lotes.length);
});

test("quem ergue uma casa não toma a rua nem o vizinho por andaime", () => {
	const r = relevo(raioDaVila(6), morro);
	const v = planejarVila(pedido(), r);
	const ruas = v.lotes.filter((l) => l.tipo !== "casa" && l.pisos);
	for (const l of casas(v)) {
		const chao = chaoDoLote(v, r, l);
		const em = (x: number, z: number) => (x < chao.x || z < chao.z || x >= chao.x + chao.largura ? undefined : chao.alturas[(z - chao.z) * chao.largura + x - chao.x]);
		for (const rua of ruas) for (const [k, y] of Object.entries(rua.pisos!)) {
			const [x, z] = k.split(",").map(Number);
			const h = em(x!, z!);
			if (h !== undefined) assert.ok(h >= y, `${l.nome} arrancaria a ${rua.nome} em ${k}`);
		}
	}
	// Na rua, só o que ela calça.
	const rua = ruas.find((l) => l.tipo === "rua")!;
	const chao = chaoDoLote(v, r, rua);
	assert.ok(chao.alturas.some((y) => y > 100) && chao.alturas.some((y) => y < 80));
	for (const a of casas(v)) for (const b of casas(v)) assert.equal(seAtrapalham(a, b), false);
	assert.ok(casas(v).some((c) => seAtrapalham(rua, c)));
});

/** O chão que a vila deixa: o que ela tira e põe em volta de cada lote, por cima do relevo. */
function comoFica(v: Vila, r: Relevo) {
	const firme = new Map<string, number>(), tirado = new Set<string>(), posto = new Map<string, number>();
	for (const l of v.lotes) if (!l.solto) {
		const o = l.origem!;
		if (l.pisos) for (const [k, y] of Object.entries(l.pisos)) firme.set(k, y);
		else for (const b of l.projeto!.blocos) if (b.y <= 2) firme.set(`${o.x + b.x},${o.z + b.z}`, o.y);
		for (const p of voltaDoLote(v, r, l)) {
			const k = `${o.x + p.x},${o.y + p.y},${o.z + p.z}`;
			assert.ok(!tirado.has(k), `dois lotes cavam ${k}`);
			tirado.add(k);
		}
		for (const p of l.alicerce!) posto.set(`${o.x + p.x},${o.z + p.z}`, Math.max(o.y + p.y, posto.get(`${o.x + p.x},${o.z + p.z}`) ?? -Infinity));
	}
	const altura = (x: number, z: number) => {
		const k = `${x},${z}`, c = colunaEm(r, x, z);
		if (firme.has(k)) return firme.get(k)!;
		let y = c?.y ?? NaN;
		while (tirado.has(`${x},${y},${z}`)) y--;
		return Math.max(y, posto.get(k) ?? -Infinity);
	};
	return { firme, altura };
}

test("em volta de casa, campo, rua e praça não sobra parede de terra nem vão: o terreno chega em degraus de um bloco", () => {
	// Ladeiras, um barranco de quatro blocos e uma cratera.
	const bruto = (x: number, z: number) => 64 + Math.round(4 * Math.sin(x / 11) + 3 * Math.cos(z / 9)) + (x + z > 25 ? 4 : 0) - (Math.hypot(x + 20, z - 12) < 6 ? 4 : 0);
	for (const chao of [bruto, morro]) {
		const r = relevo(72, chao);
		const v = planejarVila({ ...pedido(seis.slice(0, 4)), uteis: [{ campo: "bosque" }] }, r);
		conferirPlano(v, r);
		const { firme, altura } = comoFica(v, r);
		let encostados = 0;
		for (const [k, y] of firme) {
			const [x, z] = k.split(",").map(Number) as [number, number];
			for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) if (!firme.has(`${x + dx},${z + dz}`) && Math.abs(altura(x + dx, z + dz) - y) >= 2) encostados++;
		}
		assert.ok(encostados <= 4, `${encostados} beiras com parede ou vão de dois blocos`);
		for (const l of v.lotes) assert.equal(new Set(l.alicerce!.map((a) => `${a.x},${a.y},${a.z}`)).size, l.alicerce!.length, `${l.nome}: a mesma terra duas vezes`);
		// Quem ergue sabe até onde vai a terra posta: senão a tiraria por andaime.
		for (const l of v.lotes) {
			const c = chaoDoLote(v, r, l), o = l.origem!;
			for (const a of l.alicerce!) {
				const [x, z] = [o.x + a.x - c.x, o.z + a.z - c.z];
				if (x >= 0 && z >= 0 && x < c.largura && z * c.largura < c.alturas.length && !l.projeto!.blocos.some((b) => b.x === a.x && b.z === a.z)) assert.ok(c.alturas[z * c.largura + x]! >= o.y + a.y, l.nome);
			}
		}
	}
});

test("o caminho de cada porta e porteira tem três blocos de largura, sem poste no meio", () => {
	const r = relevo(72, morro);
	const v = planejarVila({ ...pedido(), uteis: [{ campo: "bosque" }, { modelo: "armazem" }] }, r);
	const { firme } = comoFica(v, r);
	const postes = new Set(v.lotes.filter((l) => l.pisos).flatMap((l) => l.projeto!.blocos.filter((b) => /_fence$/.test(b.estado)).map((b) => `${l.origem!.x + b.x},${l.origem!.z + b.z}`)));
	for (const l of v.lotes) if (deFrente(l)) {
		const e = { x: l.origem!.x + l.projeto!.entrada.x, z: l.origem!.z + l.projeto!.entrada.z };
		for (const d of [-1, 0, 1]) {
			const k = v.eixo === "x" ? `${e.x + d},${e.z}` : `${e.x},${e.z + d}`;
			assert.ok(firme.has(k) && !postes.has(k), `${l.nome} em ${k}`);
		}
	}
});

test("vila maior e casas grandes também cabem", () => {
	const doze = Array.from({ length: 12 }, (): PedidoDeObra => ({ tamanho: "media", estilo: "campo" }));
	const r = relevo(raioDaVila(12, "media"), morro);
	conferirPlano(planejarVila(pedido(doze), r), r);
});

test("rua cheia: olhando o terreno da ponta, ela continua de onde parou e cabe mais", () => {
	const r = relevo(50, morro);
	const v = planejarVila(pedido(), r);
	const encher = () => { for (let i = 0; i < 40; i++) acrescentar(v, r, { estilo: "cabana" }); };
	assert.throws(encher, VilaInviavel);
	const [antes, lotes] = [structuredClone(v.rua), structuredClone(casas(v))];
	const [ponta] = pontasDaRua(v, r);
	assert.ok(ponta, "a rua só parou porque ninguém viu o que vem depois");
	const visto = relevo(48, (x, z) => morro(x + ponta.x, z + ponta.z));
	const maior = juntarRelevos(r, { ...visto, x: visto.x + ponta.x, z: visto.z + ponta.z });
	assert.equal(colunaEm(maior, 0, 0)!.y, colunaEm(r, 0, 0)!.y);
	assert.ok(alongarRua(v, maior) > 40);
	for (const [i, y] of antes.alturas.entries()) assert.equal(v.rua.alturas[antes.de + i - v.rua.de], y, "o que já estava traçado não muda");
	assert.ok(v.rua.alturas.every((y, i, t) => i === 0 || Math.abs(y - t[i - 1]!) <= 1), "sem degrau de dois blocos");
	const nova = acrescentar(v, maior, { campo: "mina" });
	assert.equal(nova.tipo, "mina");
	assert.deepEqual(casas(v).slice(0, lotes.length).map((l) => l.origem), lotes.map((l) => l.origem));
	conferirPlano(v, maior);
});

test("rua que acaba na água não tem ponta para olhar", () => {
	const r = relevo(60, () => 64, (x, z) => Math.max(Math.abs(x), Math.abs(z)) > 45);
	assert.deepEqual(pontasDaRua(planejarVila(pedido(), r), r), []);
});

test("o poste de luz da vila não segura a rua; o de outra pessoa, sim", () => {
	const chao = relevo(20, () => 64), vazio: Relevo = { ...relevo(1, () => 64), x: -20, z: -20 };
	chao.colunas = chao.colunas.map((c, i) => (i % chao.largura === 20 ? { ...c, ruim: true, poste: true as const } : c));
	const nossa = { x: -20, z: -20, largura: 41, fundo: 21 };
	const r = juntarRelevos(vazio, chao, nossa);
	assert.deepEqual([colunaEm(r, 0, -5)!.ruim, colunaEm(r, 0, 5)!.ruim], [false, true]);
	assert.equal(colunaEm(juntarRelevos(vazio, chao), 0, -5)!.ruim, true);
});

test("buraco da natureza dentro da vila é tapado sem encher até o fundo; lagoa, vala de subir e buraco de fora ficam", () => {
	type Lugar = { x: number; z: number };
	const plano = planejarVila(pedido(), relevo(80, () => 64)), a = areaDaVila(plano, 16);
	/** Cantos de mato a esta distância de todo lote: perto deles quem tapa é o lote, e longe, um lote só para isso. */
	const cantos = (folga: number) => {
		const saida: Lugar[] = [];
		for (let z = a.z; z < a.z + a.fundo - 3; z++) for (let x = a.x; x < a.x + a.largura - 4; x++) {
			if (saida.every((p) => Math.max(Math.abs(p.x - x), Math.abs(p.z - z)) > 6) && !plano.lotes.some((l) => x + 3 >= l.area.x - folga && z + 2 >= l.area.z - folga && x < l.area.x + l.area.largura + folga && z < l.area.z + l.area.fundo + folga)) saida.push({ x, z });
		}
		return saida;
	};
	const [longe] = cantos(9), [perto, lagoa, vala] = cantos(1).filter((p) => longe && Math.max(Math.abs(p.x - longe.x), Math.abs(p.z - longe.z)) > 6);
	assert.ok(longe && lagoa && vala && perto, "há mato entre os lotes");
	const em = (p: Lugar, x: number, z: number) => x >= p.x && x < p.x + 4 && z >= p.z && z < p.z + 3;
	const r = relevo(80, (x, z) => (em(longe, x, z) || em(perto, x, z) ? 44 : em(lagoa, x, z) ? 61 : em(vala, x, z) ? 64 - Math.min(2, x - vala.x + 1) : x > 74 && x < 78 && z > 74 && z < 78 ? 40 : 64));
	for (const [i, c] of r.colunas.entries()) if (em(lagoa, i % r.largura + r.x, Math.floor(i / r.largura) + r.z)) Object.assign(c, { agua: true, ruim: true });
	const v = planejarVila(pedido(), r);
	conferirPlano(v, r);
	assert.deepEqual(areaDaVila(v, 16), a, "tapar um buraco não estica a vila");
	const deles = () => v.lotes.filter((l) => l.tipo === "buraco");
	assert.ok(deles().some((l) => l.area.x === longe.x && l.area.z === longe.z && l.area.largura === 4 && l.area.fundo === 3 && l.y === 64), descreverVila(v).join("\n"));
	assert.ok(!deles().some((l) => [lagoa, vala].some((p) => em(p, l.area.x, l.area.z))));
	const { altura } = comoFica(v, r);
	for (const p of [longe, perto]) for (let z = p.z; z < p.z + 3; z++) for (let x = p.x; x < p.x + 4; x++) assert.equal(altura(x, z), 64, `coluna ${x},${z}`);
	const terra = v.lotes.flatMap((l) => [...l.alicerce!, ...(l.tipo === "buraco" ? l.projeto!.blocos : [])]).length;
	assert.ok(terra <= 2 * 24, `${terra} de terra: até o fundo seriam ${20 * 24}`);
	const antes = deles().length;
	acrescentar(v, r, { estilo: "cabana" });
	assert.ok(deles().length <= antes, "mudar o plano não repete o lote");
});

test("equipe maior que o dormitório: as primeiras camas não mudam, e as que faltam vão para as casas prontas", () => {
	const r = relevo(80, () => 64), v = planejarVila(pedido(), r), quatro = lugaresDasCamas(v, r, 4), cabem = lugaresDasCamas(v, r, 99).length;
	assert.equal(quatro.length, 4);
	assert.ok(cabem >= 5, `${cabem} no dormitório`);
	for (const l of casas(v)) l.estado = "pronto";
	const oito = lugaresDasCamas(v, r, 8);
	assert.equal(oito.length, 8);
	assert.deepEqual(oito.slice(0, 4), quatro);
	assert.equal(new Set(oito.map((p) => `${p.x},${p.y},${p.z}`)).size, 8);
});

const dez = Array.from({ length: 10 }, (_, i): PedidoDeObra => seis[i % 6]!);
const uteis: PedidoDeObra[] = [{ campo: "cercado", bicho: "chicken" }, { campo: "bosque" }, { modelo: "armazem" }, { campo: "mina" }];
const cruzam = (a: Lote["area"], b: Lote["area"], folga = 0) => a.x - folga < b.x + b.largura && b.x - folga < a.x + a.largura && a.z - folga < b.z + b.fundo && b.z - folga < a.z + a.fundo;

/** Com duas ruas: tudo o que valia para uma, e as esquinas livres. */
function conferirCruz(v: Vila, r: Relevo): void {
	conferirPlano(v, r);
	const calcadas = new Map(v.lotes.filter((l) => l.tipo === "rua" || l.tipo === "praca").flatMap((l) => Object.entries(l.pisos!)));
	const daPraca = new Set([`${v.centro.x},${v.centro.z}`]);
	for (const k of daPraca) {
		const [x, z] = k.split(",").map(Number) as [number, number];
		for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) if (calcadas.has(`${x + dx},${z + dz}`)) daPraca.add(`${x + dx},${z + dz}`);
	}
	assert.equal(daPraca.size, calcadas.size, "da praça se anda por todas as ruas");
	const deFora = v.lotes.filter(deFrente);
	for (const l of deFora) {
		const { entrada } = l.projeto!, porta = { x: l.origem!.x + entrada.x, z: l.origem!.z + entrada.z };
		assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([x, z]) => daPraca.has(`${porta.x + x!},${porta.z + z!}`)), `${l.nome} de frente para a rua`);
		for (let x = 0; x < l.area.largura; x++) for (let z = 0; z < l.area.fundo; z++) assert.equal(colunaEm(r, l.area.x + x, l.area.z + z)?.ruim, false, `${l.nome} na água`);
		for (const o of deFora) if (l.travessa !== o.travessa) assert.ok(!cruzam(l.area, o.area, 8), `${l.nome} e ${o.nome} se apertam na esquina`);
		for (const s of l.subsolo ?? []) for (const o of v.lotes) if (o !== l && !o.solto) assert.ok(!cruzam(s, o.area), `a mina passa embaixo de ${o.nome}`);
	}
	for (const b of lugaresDoEstoque(v, r)) assert.ok(!calcadas.has(`${b.x},${b.z}`), "baú no meio da rua");
}

test("onde a água corta a rua reta, uma travessa na praça faz caber a vila inteira; em chão livre a rua continua uma só", () => {
	const ilha = (x: number, z: number) => Math.max(Math.abs(x), Math.abs(z)) > 52;
	const r = relevo(72, morro, ilha);
	const v = planejarVila({ ...pedido(dez), uteis }, r);
	assert.equal(casas(v).filter((l) => l.pedido?.modelo !== "armazem").length, 10);
	const frentes = v.lotes.filter((l) => l.tipo === "casa");
	assert.ok(frentes.some((l) => l.travessa) && frentes.some((l) => !l.travessa), "casas nas duas ruas");
	assert.ok(v.lotes.some((l) => l.tipo === "rua" && l.travessa));
	conferirCruz(v, r);
	assert.ok(lugaresDoEstoque(v, r).length >= 6, "os baús cabem entre as saídas da praça");
	assert.deepEqual(planejarVila({ ...pedido(dez), uteis }, r), v, "o mesmo pedido dá sempre o mesmo plano");

	const livre = planejarVila(pedido(), relevo(72, morro));
	assert.equal(livre.travessa, undefined);
	assert.ok(livre.lotes.every((l) => !l.travessa));
});

test("vila com travessa: mudar, tirar e acrescentar respeitam as duas ruas", () => {
	const r = relevo(72, morro, (x, z) => Math.max(Math.abs(x), Math.abs(z)) > 48), v = planejarVila(pedido(dez), r);
	const nela = casas(v).find((l) => l.travessa)!, meio = (l: Lote) => ({ x: l.area.x + l.area.largura / 2, z: l.area.z + l.area.fundo / 2 });
	const antes = meio(nela), nova = trocar(v, r, nela.id, { estilo: "cabana", madeira: "birch" });
	assert.equal(nova.travessa, true, "fica na mesma rua");
	assert.ok(Math.hypot(meio(nova).x - antes.x, meio(nova).z - antes.z) < 12, "e no mesmo lugar, ou quase");
	conferirCruz(v, r);
	tirar(v, r, casas(v).at(-1)!.id);
	acrescentar(v, r, { estilo: "cabana" });
	mudarEstilo(v, r, { madeira: "birch" });
	conferirCruz(v, r);
});

test("a travessa também cresce pelas pontas, sem mexer no que já estava traçado", () => {
	const r = relevo(50, morro), v = planejarVila(pedido(dez), r);
	assert.ok(v.travessa);
	const pontas = pontasDaRua(v, r);
	assert.equal(pontas.length, 4, "uma por braço");
	const antes = structuredClone(v.travessa), maior = juntarRelevos(r, relevo(90, morro));
	assert.ok(alongarRua(v, maior) > 100);
	for (const [i, y] of antes.alturas.entries()) assert.equal(v.travessa.alturas[antes.de + i - v.travessa.de], y);
	for (let i = 0; i < 4; i++) acrescentar(v, maior, { estilo: "cabana" });
	conferirCruz(v, maior);
});

test("com licença para ir mais longe, a praça sai da lagoa em que o centro caiu; sem ela, não", () => {
	const lagoa = (x: number, z: number) => Math.hypot(x, z) < 22, r = relevo(72, () => 64, lagoa);
	assert.throws(() => planejarVila(pedido(dez), r), VilaInviavel);
	const v = planejarVila({ ...pedido(dez), longe: true }, r);
	assert.equal(casas(v).length, 10);
	conferirCruz(v, r);
});

test("o bosque segue o morro: fora da rua, sem nivelar, cada árvore no chão dela e com luz a quatro passos", () => {
	const alto = (x: number, z: number) => 64 + Math.round(4 * Math.sin(x / 11) + 5 * Math.cos(z / 13)), agua = (x: number, z: number) => x > 30 && x < 36;
	const r = relevo(raioDaVila(8), (x, z) => (Math.abs(z) < 24 ? 64 : alto(x, z)), agua);
	const v = planejarVila({ ...pedido(seis.slice(0, 4)), uteis: [{ campo: "bosque" }, { modelo: "armazem" }, { campo: "mina" }] }, r);
	const b = v.lotes.find((l) => l.tipo === "bosque")!, o = b.origem!, blocos = b.projeto!.blocos;
	assert.equal(b.solto, true);
	assert.deepEqual([b.alicerce, voltaDoLote(v, r, b)], [[], []], "nada de terra");
	const pes = blocos.filter((q) => q.estado === "dirt"), luzes = blocos.filter((q) => q.estado === "torch");
	assert.ok(pes.length >= 20, String(pes.length));
	for (const p of pes) {
		const c = colunaEm(r, o.x + p.x, o.z + p.z)!;
		assert.deepEqual([c.y, c.ruim], [o.y + p.y, false]);
	}
	assert.ok(pes.filter((p) => luzes.some((l) => Math.abs(l.x - p.x) + Math.abs(l.z - p.z) <= 4)).length > pes.length * 0.8);
	for (const l of v.lotes) if (l !== b) assert.ok(l.area.x >= b.area.x + b.area.largura || b.area.x >= l.area.x + l.area.largura || l.area.z >= b.area.z + b.area.fundo || b.area.z >= l.area.z + l.area.fundo, `${l.nome} em cima do bosque`);
});

test("obra na beira de um paredão ganha uma beirada, e não terra até a base dele", () => {
	const v = planejarVila(pedido(), relevo(80, () => 64));
	const l = casas(v).toSorted((a, b) => a.area.x - b.area.x)[0]!, borda = l.origem!.x;
	// O chão cedeu logo depois da parede. Acrescentar uma casa refaz a conta da terra de todas.
	const r = relevo(80, (x) => (x < borda ? 44 : 64));
	acrescentar(v, r, { estilo: "cabana" });
	const terra = v.lotes.find((o) => o.id === l.id)!.alicerce!.map((p) => ({ x: l.origem!.x + p.x, y: l.origem!.y + p.y })).filter((p) => p.x < borda);
	assert.ok(terra.length > 0, "a beirada foi feita");
	assert.deepEqual(terra.filter((p) => p.x < borda - 1 || p.y < 62), []);
});
