/** Dois casos reais de 30/12: o diário e a auditoria do jogo do Golem, com a hora do servidor (UTC). */
const auditoria = (dia: string, texto: string) => texto.trim().split("\n").map((l) => {
	const [h, method, x, y, z, state] = l.split(" ");
	return JSON.stringify({ at: `${dia}T${h}Z`, method, ok: true, ms: 0, params: x ? { x: Number(x), y: Number(y), z: Number(z), ...(state ? { state } : {}) } : { slot: 3 } });
});

/** 200: disse que ia replantar e passou 163 s tentando chegar a um morro. Estava mesmo parado. */
export const DIARIO_200 = [
	"1044.2  [Golem] 14:32:21  colhi 13 pés; 54 crescendo, 0 lugares sem semente",
	"1045.3  [Golem] 14:32:22  9 árvores cortadas esperam muda: vou replantar",
	"1069.1  [Golem4] 14:32:45  comida: fazer pão com o trigo que tenho",
	"1070.1  [Golem4] 14:32:46  fiz 1 bread",
	"1070.5  [Golem4] 14:32:47  comida: colher 2 carrots em (423 77 -344)",
	"1070.5  [Golem4] 14:32:47  colhendo carrots maduro em (423 77 -344)",
	"1203.3  [Golem2] 14:35:00  fiz 1 iron_boots",
	"1203.4  [Golem2] 14:35:00  me equipar para a vila (Ana): pegar 2 iron_ingot no baú (mais 2 passos)",
	"1203.9  [Golem2] 14:35:00  me equipar para a vila (Ana): pegar 1 stick no baú (mais 1 passos)",
	"1203.9  [Golem3] 14:35:00  fiz 1 bread",
	"1204.1  [Golem3] 14:35:00  comida: colher 4 wheat em (416 76 -355)",
	"1204.1  [Golem3] 14:35:00  colhendo wheat maduro em (416 76 -355)",
	"1204.7  [Golem2] 14:35:01  falhou: o baú só tinha 0 de 1 stick",
	"1204.8  [Golem2] 14:35:01  me equipar para a vila (Ana): fabricar 4 stick (mais 1 passos)",
	"1205.0  [Golem2] 14:35:01  fiz 4 stick",
	"1205.0  [Golem2] 14:35:01  me equipar para a vila (Ana): fabricar 1 iron_sword",
	"1205.4  [Golem2] 14:35:02  fiz 1 iron_sword",
	"1205.5  [Golem2] 14:35:02  me equipar para a vila (Ana): fabricar 4 oak_planks (mais 2 passos)",
	"1205.7  [Golem2] 14:35:02  fiz 4 oak_planks",
	"1205.8  [Golem2] 14:35:02  me equipar para a vila (Ana): pegar 1 iron_ingot no baú (mais 1 passos)",
	"1206.3  [Golem2] 14:35:03  me equipar para a vila (Ana): fabricar 1 shield",
	"1206.6  [Golem2] 14:35:03  fiz 1 shield",
	"1206.7  [Golem2] 14:35:03  vesti iron_helmet em (433 88 -400)",
	"1206.8  [Golem2] 14:35:03  vesti iron_chestplate em (433 88 -400)",
	"1206.9  [Golem2] 14:35:03  vesti iron_leggings em (433 88 -400)",
	"1207.0  [Golem2] 14:35:03  vesti iron_boots em (433 88 -400)",
	"1207.2  [Golem2] 14:35:04  vesti shield em (433 88 -400)",
	"1208.3  [chefe] 14:35:05  Golem2 está equipado, com a armadura toda",
	"1208.3  [chefe] 14:35:05  Golem2 fica com: casa 8: cabana de carvalho",
	"1213.8  [Golem2] 14:35:10  obra 220/315: 2 de 24 em (434 80 -419), 1.7 s",
	"1213.8  [Golem2] 14:35:10  ainda vai nesta obra: 69 oak_stairs, 1 cobblestone_stairs, 2 cobblestone_slab, 9 oak_slab, 1 cobblestone, 1 cobblestone_wall, 1 oak_door, 1 crafting_table, 1 furnace, 1 chest, 2 torch, 1 smoker, 32 dirt",
	"1213.9  [Golem2] 14:35:10  casa 8: cabana de carvalho (Ana): fabricar 4 oak_planks (mais 17 passos)",
	"1214.1  [Golem2] 14:35:10  fiz 4 oak_planks",
	"1214.1  [Golem2] 14:35:10  casa 8: cabana de carvalho (Ana): fabricar 1 crafting_table (mais 16 passos)",
	"1214.3  [Golem2] 14:35:11  fiz 1 crafting_table",
	"1214.4  [Golem2] 14:35:11  casa 8: cabana de carvalho (Ana): coletar 18 oak_log (mais 15 passos)",
	"1214.6  [Golem2] 14:35:11  árvore em (495 80 -488), 1 troncos (faltam 18 oak_log)",
	"1217.3  [Golem] 14:35:14  demorou demais para chegar a (431 102 -480)",
	"1217.4  [Golem] 14:35:14  da outra vez não cheguei a (434 103 -486): contorno por (414 64 -453), (454 84 -428), (470 90 -453)",
	"1218.9  [Golem3] 14:35:15  no caminho: potatoes em (416 76 -354)",
	"1222.3  [Golem4] 14:35:19  não cheguei a (383 89 -366) (descer 0, subir 0): estou em (396 90 -372), stopped ",
	"1222.3  [Golem4] 14:35:19  obra 42/67: 0 de 2 em (383 89 -366), 25.0 s",
	"1222.5  [Golem4] 14:35:19  comida: colher 5 wheat em (416 76 -355)",
	"1222.5  [Golem4] 14:35:19  colhendo wheat maduro em (416 76 -355)"
];
export const AUDITORIA_200 = auditoria("2026-12-30", `
17:32:20 interact.placeBlock 421 75 -355
17:32:20 interact.placeBlock 422 75 -353
17:32:21 interact.placeBlock 420 75 -348
17:32:21 interact.placeBlock 423 76 -351
17:32:22 interact.placeBlock 423 76 -351
17:32:38 container.click
17:32:38 container.click
17:32:38 container.click
17:32:38 container.click
17:32:38 container.click
17:32:38 container.click
17:32:38 container.click
17:32:38 container.click
17:32:38 container.click
17:32:38 container.click
17:32:38 container.click
`);

/** 240: calado por 252 s, cortando e replantando o bosque. */
export const DIARIO_240 = [
	"8311.8  [Golem] 16:34:10  não chego na árvore em (439 78 111)",
	"8319.1  [chefe] 16:34:17  de volta para a fila: cuidar: cercado de galinhas (Golem2: demorou demais para chegar a (462 52 72))",
	"8319.2  [chefe] 16:34:17  Golem2 fica com: juntar 16 comida para a equipe (o estoque de comida está baixo)",
	"8329.6  [chefe] 16:34:28  IA (estrategista): US$ 0.0427, 10.2 s",
	"8330.6  [chefe] 16:34:29  ronda: Três cuidam de comida e um do bosque, com 592 troncos já nos baús; ninguém está construindo e as galinhas seguem esquecidas.",
	"8376.7  [Golem] 16:35:15  fiquei sem muda para replantar em (449 79 116)",
	"8629.4  [Golem] 16:39:27  cortei 21 de 22 árvores do bosque",
	"8678.7  [chefe] 16:40:17  resumo: 28 de 44 obras prontas. Golem: cuidar: bosque; Golem2: juntar 16 comida para a equipe; Golem3: cuidar: cercado de ovelhas; Golem4: cuidar: cercado de vacas. No estoque: 7 ferros e 11 comidas. Ainda falta resolver: 9 blocos a consertar em: casa 6: casa de pedra de carvalho, rua 16, rua 84.",
	"8722.0  [Golem] 16:41:00  esvaziei a mochila no estoque: de 26 para 15 pilhas",
	"8723.3  [chefe] 16:41:01  Golem cortou o que cresceu e replantou: bosque.",
	"8723.3  [chefe] 16:41:01  Golem fica com: buraco 88 (ninguém está construindo, e ele já leva 114 terras para tapar o buraco)"
];
export const AUDITORIA_240 = auditoria("2026-12-30", `
19:35:20 interact.breakBlock 454 80 96
19:35:21 interact.breakBlock 454 81 96
19:35:21 interact.breakBlock 454 82 96
19:35:22 interact.breakBlock 454 83 96
19:35:23 interact.breakBlock 454 84 96
19:35:24 interact.breakBlock 454 85 96
19:35:26 interact.placeAt 454 80 96 minecraft:oak_sapling
19:35:26 interact.breakBlock 457 81 97
19:35:27 interact.breakBlock 457 82 97
19:35:27 interact.breakBlock 457 81 96
19:35:28 interact.breakBlock 457 82 96
19:35:28 interact.breakBlock 457 81 95
19:35:29 interact.breakBlock 457 82 95
19:35:29 interact.breakBlock 457 81 94
19:35:30 interact.breakBlock 457 82 94
19:35:31 interact.breakBlock 451 82 92
19:35:32 interact.breakBlock 457 82 92
19:35:34 interact.breakBlock 454 81 101
19:35:35 interact.breakBlock 454 82 101
19:35:35 interact.breakBlock 454 83 101
19:35:36 interact.breakBlock 454 84 101
19:35:37 interact.placeAt 454 81 101 minecraft:oak_sapling
19:35:41 interact.breakBlock 454 79 116
19:35:42 interact.breakBlock 454 80 116
19:35:42 interact.breakBlock 454 81 116
19:35:43 interact.breakBlock 454 82 116
19:35:44 interact.breakBlock 454 83 116
19:35:45 interact.breakBlock 454 84 116
19:35:46 interact.placeAt 454 79 116 minecraft:oak_sapling
19:35:51 interact.breakBlock 459 79 96
19:35:52 interact.breakBlock 459 80 96
19:35:53 interact.breakBlock 459 81 96
19:35:54 interact.breakBlock 459 82 96
19:35:55 interact.breakBlock 459 83 96
19:35:56 interact.placeAt 459 79 96 minecraft:oak_sapling
19:35:56 interact.breakBlock 459 79 101
19:35:57 interact.breakBlock 459 80 101
19:35:58 interact.breakBlock 459 81 101
19:35:59 interact.breakBlock 459 82 101
19:36:00 interact.breakBlock 459 83 101
19:36:00 interact.breakBlock 459 84 101
19:36:06 interact.placeAt 459 79 101 minecraft:oak_sapling
19:36:07 interact.breakBlock 459 79 106
19:36:08 interact.breakBlock 459 80 106
19:36:09 interact.breakBlock 459 81 106
19:36:09 interact.breakBlock 459 82 106
19:36:10 interact.breakBlock 459 83 106
19:36:11 interact.breakBlock 459 84 106
19:36:15 interact.placeAt 459 79 106 minecraft:oak_sapling
19:36:16 interact.breakBlock 459 79 111
19:36:17 interact.breakBlock 459 80 111
19:36:18 interact.breakBlock 459 81 111
19:36:19 interact.breakBlock 459 82 111
19:36:20 interact.breakBlock 459 83 111
19:36:21 interact.breakBlock 459 84 111
19:36:34 interact.placeAt 459 79 111 minecraft:oak_sapling
19:36:35 interact.breakBlock 459 79 116
19:36:36 interact.breakBlock 459 80 116
19:36:37 interact.breakBlock 459 81 116
19:36:38 interact.breakBlock 459 82 116
19:36:39 interact.breakBlock 459 83 116
19:36:39 interact.breakBlock 459 84 116
19:36:44 interact.placeAt 459 79 116 minecraft:oak_sapling
19:36:45 interact.breakBlock 459 78 121
19:36:46 interact.breakBlock 459 79 121
19:36:47 interact.breakBlock 459 80 121
19:36:48 interact.breakBlock 459 81 121
19:36:49 interact.breakBlock 459 82 121
19:36:56 interact.placeAt 459 78 121 minecraft:oak_sapling
19:36:56 interact.breakBlock 462 79 119
19:36:57 interact.breakBlock 462 79 120
19:36:57 interact.breakBlock 462 79 121
19:36:58 interact.breakBlock 462 79 122
19:37:05 interact.breakBlock 464 78 101
19:37:06 interact.breakBlock 464 79 101
19:37:07 interact.breakBlock 464 80 101
19:37:07 interact.breakBlock 464 81 101
19:37:10 interact.breakBlock 463 79 101
19:37:11 interact.breakBlock 464 79 100
19:37:12 interact.breakBlock 465 79 101
19:37:12 interact.breakBlock 463 79 100
19:37:13 interact.breakBlock 465 79 100
19:37:13 interact.breakBlock 465 79 102
19:37:14 interact.breakBlock 464 79 99
19:37:15 interact.breakBlock 464 79 103
19:37:15 interact.breakBlock 462 79 100
19:37:16 interact.breakBlock 462 79 102
19:37:17 interact.breakBlock 463 79 99
19:37:17 interact.breakBlock 463 79 103
19:37:18 interact.breakBlock 465 79 103
19:37:19 interact.placeAt 464 78 101 minecraft:oak_sapling
19:37:21 interact.breakBlock 464 79 106
19:37:22 interact.breakBlock 464 80 106
19:37:23 interact.breakBlock 464 81 106
19:37:24 interact.breakBlock 464 82 106
19:37:25 interact.breakBlock 464 83 106
19:37:33 interact.placeAt 464 79 106 minecraft:oak_sapling
19:37:34 interact.breakBlock 464 78 111
19:37:35 interact.breakBlock 464 79 111
19:37:36 interact.breakBlock 464 80 111
19:37:36 interact.breakBlock 464 81 111
19:37:37 interact.breakBlock 464 82 111
19:37:38 interact.breakBlock 464 83 111
19:37:46 interact.placeAt 464 78 111 minecraft:oak_sapling
19:37:47 interact.breakBlock 464 78 116
19:37:48 interact.breakBlock 464 79 116
19:37:49 interact.breakBlock 464 80 116
19:37:49 interact.breakBlock 464 81 116
19:37:50 interact.breakBlock 464 82 116
19:37:56 interact.placeAt 464 78 116 minecraft:oak_sapling
19:37:58 interact.breakBlock 464 78 121
19:37:59 interact.breakBlock 464 79 121
19:38:00 interact.breakBlock 464 80 121
19:38:00 interact.breakBlock 464 81 121
19:38:10 interact.placeAt 464 78 121 minecraft:oak_sapling
19:38:19 interact.breakBlock 469 79 91
19:38:20 interact.breakBlock 469 80 91
19:38:20 interact.breakBlock 469 81 91
19:38:21 interact.breakBlock 469 82 91
19:38:22 interact.breakBlock 469 83 91
19:38:26 interact.placeAt 469 79 91 minecraft:oak_sapling
19:38:28 interact.breakBlock 469 79 96
19:38:29 interact.breakBlock 469 80 96
19:38:29 interact.breakBlock 469 81 96
19:38:30 interact.breakBlock 469 82 96
19:38:31 interact.breakBlock 469 83 96
19:38:32 interact.breakBlock 469 84 96
19:38:34 interact.placeAt 469 79 96 minecraft:oak_sapling
19:38:34 interact.breakBlock 469 80 99
19:38:35 interact.breakBlock 468 80 99
19:38:35 interact.breakBlock 470 80 99
19:38:36 interact.breakBlock 467 80 99
19:38:37 interact.breakBlock 469 79 101
19:38:38 interact.breakBlock 469 80 101
19:38:39 interact.breakBlock 469 81 101
19:38:40 interact.breakBlock 469 82 101
19:38:45 interact.breakBlock 466 82 98
19:38:45 interact.breakBlock 466 79 99
19:38:46 interact.breakBlock 466 79 101
19:38:46 interact.breakBlock 467 82 98
19:38:47 interact.breakBlock 467 81 99
19:38:48 interact.breakBlock 467 82 99
19:38:48 interact.breakBlock 467 83 100
19:38:49 interact.breakBlock 467 80 101
19:38:49 interact.breakBlock 467 81 101
19:38:50 interact.breakBlock 467 82 101
19:38:50 interact.breakBlock 467 83 101
19:38:51 interact.breakBlock 467 80 102
19:38:52 interact.breakBlock 467 81 102
19:38:52 interact.breakBlock 467 82 102
19:38:53 interact.breakBlock 468 82 98
19:38:56 interact.placeAt 469 79 101 minecraft:oak_sapling
19:39:01 interact.breakBlock 469 78 111
19:39:02 interact.breakBlock 469 79 111
19:39:02 interact.breakBlock 469 80 111
19:39:03 interact.breakBlock 469 81 111
19:39:04 interact.breakBlock 469 82 111
19:39:27 interact.placeAt 469 78 111 minecraft:oak_sapling
19:39:54 interact.placeAt 444 82 101 minecraft:oak_sapling
19:39:59 interact.placeAt 449 80 91 minecraft:oak_sapling
19:39:59 interact.breakBlock 449 82 93
19:40:00 interact.breakBlock 449 83 93
19:40:00 interact.breakBlock 448 82 93
19:40:01 interact.breakBlock 448 83 93
19:40:01 interact.breakBlock 450 82 93
19:40:02 interact.breakBlock 450 83 93
19:40:02 interact.breakBlock 447 83 93
19:40:03 interact.breakBlock 451 83 93
19:40:08 interact.placeAt 449 82 96 minecraft:oak_sapling
19:40:12 interact.placeAt 449 82 106 minecraft:oak_sapling
19:40:15 interact.placeAt 449 79 116 minecraft:oak_sapling
19:40:22 interact.placeAt 454 80 91 minecraft:oak_sapling
19:40:23 interact.placeAt 459 80 91 minecraft:oak_sapling
19:40:24 interact.placeAt 464 80 91 minecraft:oak_sapling
19:40:26 interact.placeAt 464 79 96 minecraft:oak_sapling
19:40:30 interact.placeAt 469 78 106 minecraft:oak_sapling
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:52 container.click
19:40:55 container.click
19:40:55 container.click
19:40:55 container.click
19:40:55 container.click
19:40:55 container.click
19:40:55 container.click
19:40:55 container.click
19:40:55 container.click
19:40:55 container.click
19:40:55 container.click
19:40:57 container.click
19:40:57 container.click
19:40:57 container.click
19:40:57 container.click
19:40:57 container.click
19:40:59 container.click
19:41:00 container.click
`);
