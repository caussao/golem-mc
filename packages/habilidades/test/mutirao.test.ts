import assert from "node:assert/strict";
import { test } from "node:test";
import { irParaACama } from "../src/mutirao.ts";
import { morarEm } from "../src/passeios.ts";
import { abrirCanto, largueiACama, rearmarCama } from "../src/toca.ts";
import { raioDaNoite } from "../src/subsolo.ts";
import { MundoFalso } from "./mundo-falso.ts";

test("o guia arma a cama pelo lado que estiver livre: num deles alguém deixou uma bancada", async () => {
	for (const lado of [undefined, "crafting_table", "white_bed[facing=north,part=foot]"]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 6.5 }), ctx = m.contexto(), cama = { x: 0, y: 64, z: 0 };
		if (lado) m.mundo.set("1,64,0", lado);
		m.dar([["white_bed", 1]]);
		await irParaACama(ctx, { cama, armar: [cama] });
		assert.match(m.estado(cama), /_bed/, lado);
		assert.deepEqual(ctx.memoria.guardado("cama"), cama);
		if (lado) assert.equal(m.estado({ x: 1, y: 64, z: 0 }), lado, "o que é de outro fica");
	}
});

test("a cama que acabou de entrar no baú chega ao quadro uns segundos depois: o guia espera por ela", async () => {
	const m = new MundoFalso({ x: 0.5, y: 64, z: 6.5 }), ctx = m.contexto(), cama = { x: 0, y: 64, z: 0 };
	let respiros = 0;
	const respirar = ctx.respirar.bind(ctx), todos = ctx.memoria.todos.bind(ctx.memoria);
	// A notícia nunca mostra um baú de verdade aqui: basta ver que ele olhou de novo depois dela, e só então disse que falta.
	Object.assign(ctx, { respirar: async (ms?: number) => { respiros++; return respirar(ms); } });
	ctx.memoria.guardar("meus", ["3,64,6"]);
	Object.assign(ctx.memoria, { todos: (tipo: string, dim: string) => tipo === "bau" && respiros >= 3 ? [{ x: 3, y: 64, z: 6, dados: { itens: { black_bed: 1 } } }] : todos(tipo as "bau", dim) });
	await assert.rejects(irParaACama(ctx, { cama, armar: [cama] }), (x: Error) => !/faltam \d+ camas/.test(x.message));
	assert.ok(respiros >= 3);
});

test("renasceu num canto fechado por duas camas, um baú e a parede: desarma a dele e sai; com um lado livre, ou teto alto, não mexe em nada", async () => {
	for (const caso of ["fechado", "livre", "alto"]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 0.5 }), ctx = m.contexto(), minha = { x: -1, y: 64, z: 0 };
		m.mundo.set("-1,64,0", "white_bed[facing=north,part=foot]").set("-1,64,-1", "white_bed[facing=north,part=head]")
			.set("0,64,-1", "gray_bed[facing=north,part=foot]").set("0,64,-2", "gray_bed[facing=north,part=head]").set("0,64,1", "oak_planks").set("0,65,1", "oak_planks");
		if (caso !== "livre") m.mundo.set("1,64,0", "chest[facing=west]");
		if (caso !== "alto") for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) m.mundo.set(`${x},66,${z}`, "oak_planks");
		ctx.memoria.guardar("cama", minha);
		assert.equal(await abrirCanto(ctx), caso === "fechado", caso);
		assert.equal(m.estado(minha) === "air", caso === "fechado", caso);
		assert.match(m.estado({ x: 0, y: 64, z: -1 }), /gray_bed/, "a do colega fica");
		assert.deepEqual(ctx.memoria.guardado("cama"), caso === "fechado" ? null : minha);
	}
});

test("uma ordem nova o tirou da cama: antes do serviço seguinte ela volta igual ao lugar, e continua a dele", async () => {
	for (const longe of [false, true]) {
		const m = new MundoFalso({ x: longe ? 30.5 : 0.5, y: 64, z: 1.5 }), ctx = m.contexto(), cama = { x: 0, y: 64, z: 0 };
		m.dar([["white_bed", 1]]);
		ctx.memoria.guardar("cama", cama);
		largueiACama(ctx, cama, "white_bed[facing=east,part=foot,occupied=true]");
		await rearmarCama(ctx);
		assert.equal(/white_bed\[.*facing=east/.test(m.estado(cama)), !longe, m.estado(cama));
		assert.deepEqual(ctx.memoria.guardado("cama"), longe ? null : cama);
		await rearmarCama(ctx);
	}
});

test("cama encostada na parede da casa: ele entra e para ao lado dela, e não do lado de fora", async () => {
	for (const morar of [true, false]) {
		const m = new MundoFalso({ x: 0.5, y: 64, z: -4.5 }), ctx = m.contexto(), cama = { x: 0, y: 64, z: 0 };
		// Casa de 5 por 5 com a porta do outro lado: a parede norte passa a um bloco da cama.
		for (let x = -1; x <= 4; x++) for (let z = -1; z <= 4; z++) if (x === -1 || x === 4 || z === -1 || z === 4) for (const y of [64, 65, 66]) if (!(x === 2 && z === 4 && y < 66)) m.mundo.set(`${x},${y},${z}`, "stone");
		m.mundo.set("0,64,0", "white_bed[facing=east,part=foot]").set("1,64,0", "white_bed[facing=east,part=head]");
		if (morar) await morarEm(ctx, cama);
		else await irParaACama(ctx, { cama, armar: [] });
		const e = await ctx.corpo.estado();
		assert.ok(e.x > 0 && e.x < 4 && e.z > 0 && e.z < 4, `parou em ${e.x} ${e.z}`);
		assert.deepEqual(ctx.memoria.guardado("cama"), cama);
	}
});

test("casa sem a cama: leva a da mochila ou a dele, virada como no projeto; sem nenhuma, ou com outro dormindo nela, diz que falta", async () => {
	const la = { x: 0, y: 64, z: 0 }, antiga = { x: 9, y: 64, z: 9 };
	const mudar = async (o: { mochila?: boolean; armada?: boolean; ocupada?: boolean; rumo?: "south" | "east" }) => {
		const m = new MundoFalso({ x: 0.5, y: 64, z: 6.5 }), ctx = m.contexto();
		if (o.mochila) m.dar([["brown_bed", 1]]);
		if (o.armada) m.mundo.set("9,64,9", "white_bed[facing=north,part=foot]").set("9,64,8", "white_bed[facing=north,part=head]");
		if (o.ocupada) ctx.corpo.entidades = async () => [{ uuid: "b", tipo: "player", especie: "player", x: 9.5, y: 64.69, z: 8.8, distancia: 3 }] as never;
		ctx.memoria.guardar("cama", antiga);
		const erro = await morarEm(ctx, la, o.rumo).then(() => "", (x: Error) => x.message);
		return { erro, la: m.estado(la), antiga: m.estado(antiga), cama: ctx.memoria.guardado("cama") };
	};
	const sua = await mudar({ armada: true, rumo: "south" });
	assert.equal(sua.erro, "");
	assert.match(sua.la, /^white_bed\[.*facing=south/);
	assert.equal(sua.antiga, "air");
	assert.deepEqual(sua.cama, la);
	const mochila = await mudar({ mochila: true, armada: true, rumo: "east" });
	assert.match(mochila.la, /^brown_bed\[.*facing=east/);
	assert.match(mochila.antiga, /_bed/, "a de antes fica para quem precisar");
	assert.match((await mudar({ mochila: true })).la, /_bed/, "sem saber o rumo, um que caiba");
	assert.match((await mudar({})).erro, /ainda não tem cama/);
	const ocupada = await mudar({ armada: true, ocupada: true });
	assert.match(ocupada.erro, /ainda não tem cama/);
	assert.match(ocupada.antiga, /_bed/);
	assert.deepEqual(ocupada.cama, antiga);
});

test("quanto mais noite pela frente, mais longe vai o túnel", () => {
	assert.deepEqual([undefined, 60_000, 5 * 60_000, 9 * 60_000].map(raioDaNoite), [24, 24, 40, 72]);
});
