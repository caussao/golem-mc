import { inflateRawSync } from "node:zlib";

/** Lê de um .jar (zip) os arquivos aceitos por `querer`. Não suporta zip64 nem criptografia. */
export function lerZip(zip: Buffer, querer: (nome: string) => boolean): Map<string, Buffer> {
	let fim = zip.length - 22;
	while (fim >= 0 && zip.readUInt32LE(fim) !== 0x06054b50) fim--;
	if (fim < 0) throw new Error("não é um arquivo .jar válido");
	const arquivos = new Map<string, Buffer>();
	let p = zip.readUInt32LE(fim + 16);
	for (let i = zip.readUInt16LE(fim + 10); i > 0; i--) {
		const metodo = zip.readUInt16LE(p + 10);
		const tamanho = zip.readUInt32LE(p + 20);
		const nNome = zip.readUInt16LE(p + 28);
		const local = zip.readUInt32LE(p + 42);
		const nome = zip.toString("utf8", p + 46, p + 46 + nNome);
		if (querer(nome)) {
			const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
			const dados = zip.subarray(inicio, inicio + tamanho);
			arquivos.set(nome, metodo === 0 ? dados : inflateRawSync(dados));
		}
		p += 46 + nNome + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
	}
	return arquivos;
}
