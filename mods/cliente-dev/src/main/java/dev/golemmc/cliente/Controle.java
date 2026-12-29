package dev.golemmc.cliente;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.blaze3d.platform.InputConstants;
import java.util.HashSet;
import java.util.Set;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.inventory.AbstractContainerScreen;
import net.minecraft.client.gui.screens.inventory.AbstractSignEditScreen;
import net.minecraft.client.gui.screens.inventory.BookEditScreen;
import net.minecraft.client.input.CharacterEvent;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonInfo;

/**
 * Uma pessoa jogando no lugar do Golem, pela janela do programa. O jogo dele fica escondido e sem foco, então o
 * teclado e o mouse chegam pela ponte e entram aqui como se fossem os do computador. O chat não abre: os comandos do
 * Golem só saem pelo programa dele, que confere quais podem.
 */
public final class Controle {
	/** Sem notícia da janela, ninguém fica andando sozinho com a tecla presa. */
	private static final long SOLTA_MS = 1_500;
	/** Antes de o Golem retomar o corpo, que é em 8 s. */
	private static final long DEVOLVE_MS = 5_000;
	private static final int LARGURA = 1280, ALTURA = 720;
	private static final Set<Integer> teclas = new HashSet<>(), botoes = new HashSet<>();
	private static boolean ligado;
	private static long ultimo;
	private static int larguraAntes, alturaAntes;

	private Controle() { }

	public static boolean ligado() { return ligado; }
	public static boolean apertada(int tecla) { return teclas.contains(tecla); }

	/** Roda no fio do jogo. */
	public static JsonObject atender(JsonObject pedido) {
		Minecraft mc = Minecraft.getInstance();
		ultimo = System.currentTimeMillis();
		switch (pedido.get("acao").getAsString()) {
			case "assumir" -> {
				if (mc.player == null) throw new IllegalStateException("ele não está em um mundo");
				if (!ligado) assumir(mc);
			}
			case "soltar" -> soltar(mc);
			case "usar" -> { if (ligado) for (var e : pedido.getAsJsonArray("e")) usar(mc, e.getAsJsonArray()); }
			default -> throw new IllegalArgumentException("ação desconhecida");
		}
		if (ligado && tela(mc) == null && !mc.mouseHandler.isMouseGrabbed()) mc.mouseHandler.grabMouse();
		JsonObject r = new JsonObject();
		r.addProperty("ligado", ligado);
		r.addProperty("tela", tela(mc) != null);
		return r;
	}

	/** Uma vez por tique do jogo. */
	public static void conferir(Minecraft mc) {
		if (!ligado) return;
		long calado = System.currentTimeMillis() - ultimo;
		if (calado > DEVOLVE_MS) soltar(mc);
		else if (calado > SOLTA_MS) soltarTeclas(mc);
	}

	private static void assumir(Minecraft mc) {
		ligado = true;
		var janela = mc.getWindow();
		larguraAntes = janela.getScreenWidth();
		alturaAntes = janela.getScreenHeight();
		// A janela dele é pequena para ser leve; para jogar, a imagem precisa ser maior.
		if (larguraAntes < LARGURA) janela.setWindowed(LARGURA, ALTURA);
		else larguraAntes = 0;
	}

	private static void soltar(Minecraft mc) {
		if (!ligado) return;
		soltarTeclas(mc);
		// O Golem recomeça sem nada aberto. Fechar devolve à mochila o que estava no cursor.
		if (mc.player != null && tela(mc) instanceof AbstractContainerScreen<?>) mc.player.closeContainer();
		else if (podeMexer(tela(mc))) mc.gui.setScreen(null);
		KeyMapping.releaseAll();
		mc.mouseHandler.releaseMouse();
		ligado = false;
		if (larguraAntes > 0) mc.getWindow().setWindowed(larguraAntes, alturaAntes);
	}

	private static void soltarTeclas(Minecraft mc) {
		for (int t : Set.copyOf(teclas)) tecla(mc, t, 0, 0, 0);
		for (int b : Set.copyOf(botoes)) botao(mc, b, 0, 0);
	}

	private static Screen tela(Minecraft mc) { return mc.gui.screen(); }

	/** Nas outras telas, como a do chat na cama, a de morte e a de conexão perdida, só o Esc vale. */
	private static boolean podeMexer(Screen s) {
		return s instanceof AbstractContainerScreen<?> || s instanceof AbstractSignEditScreen || s instanceof BookEditScreen;
	}

	private static void usar(Minecraft mc, JsonArray e) {
		long janela = mc.getWindow().handle();
		Screen s = tela(mc);
		switch (e.get(0).getAsString()) {
			case "tecla" -> {
				int t = codigo(e.get(1).getAsString());
				if (t != 0) tecla(mc, t, simbolo(e.get(1).getAsString(), t), e.get(2).getAsInt(), e.get(3).getAsInt());
			}
			case "letra" -> { if (podeMexer(s)) mc.keyboardHandler.charTyped(janela, new CharacterEvent(e.get(1).getAsString().codePointAt(0))); }
			case "botao" -> botao(mc, e.get(1).getAsInt() + 1, e.get(2).getAsInt(), e.get(3).getAsInt());
			case "roda" -> { if (s == null || podeMexer(s)) mc.mouseHandler.onScroll(janela, 0, Math.clamp(e.get(1).getAsDouble(), -3, 3)); }
			case "vira" -> { if (s == null) mc.mouseHandler.onMove(janela, 0, 0, e.get(1).getAsDouble(), e.get(2).getAsDouble()); }
			case "aponta" -> {
				if (s == null) return;
				double x = Math.clamp(e.get(1).getAsDouble(), 0, 1) * mc.getWindow().getScreenWidth(), y = Math.clamp(e.get(2).getAsDouble(), 0, 1) * mc.getWindow().getScreenHeight();
				mc.mouseHandler.onMove(janela, x, y, 0, 0);
			}
			case "solta" -> soltarTeclas(mc);
			default -> { }
		}
	}

	/** `como`: 1 apertou, 2 segue apertada, 0 soltou. */
	private static void tecla(Minecraft mc, int t, int simbolo, int como, int mods) {
		KeyEvent e = new KeyEvent(t, simbolo, mods, como == 2);
		if (como == 0) {
			if (!teclas.remove(t)) return;
		} else {
			Screen s = tela(mc);
			if (s == null ? !deJogar(mc, e) : !podeMexer(s) && t != InputConstants.KEY_ESCAPE) return;
			teclas.add(t);
		}
		mc.keyboardHandler.keyPress(mc.getWindow().handle(), como == 0 ? InputConstants.RELEASE : como == 2 ? InputConstants.REPEAT : InputConstants.PRESS, e);
	}

	private static void botao(Minecraft mc, int b, int como, int mods) {
		if (como == 0 ? !botoes.remove(b) : tela(mc) != null && !podeMexer(tela(mc))) return;
		if (como != 0) botoes.add(b);
		mc.mouseHandler.onButton(mc.getWindow().handle(), new MouseButtonInfo(b, mods), como == 0 ? InputConstants.RELEASE : InputConstants.PRESS);
	}

	/** O que uma pessoa usa para jogar. O chat, os comandos, o menu e as teclas do MCPFabric ficam de fora. */
	private static boolean deJogar(Minecraft mc, KeyEvent e) {
		var o = mc.options;
		for (KeyMapping k : new KeyMapping[] { o.keyUp, o.keyDown, o.keyLeft, o.keyRight, o.keyJump, o.keyShift, o.keySprint, o.keyInventory, o.keySwapOffhand, o.keyDrop, o.keyPlayerList, o.keyUse, o.keyAttack, o.keyPickItem }) if (k.matches(e)) return true;
		for (KeyMapping k : o.keyHotbarSlots) if (k.matches(e)) return true;
		return false;
	}

	/** Do nome que o navegador dá ao lugar da tecla para o número que o jogo usa. */
	private static int codigo(String nome) {
		if (nome.matches("Key[A-Z]")) return InputConstants.KEY_A + nome.charAt(3) - 'A';
		if (nome.matches("Digit[1-9]")) return InputConstants.KEY_1 + nome.charAt(5) - '1';
		return switch (nome) {
			case "Digit0" -> InputConstants.KEY_0;
			case "Space" -> InputConstants.KEY_SPACE;
			case "ShiftLeft" -> InputConstants.KEY_LSHIFT;
			case "ShiftRight" -> InputConstants.KEY_RSHIFT;
			case "ControlLeft" -> InputConstants.KEY_LCONTROL;
			case "ControlRight" -> InputConstants.KEY_RCONTROL;
			case "Tab" -> InputConstants.KEY_TAB;
			case "Escape" -> InputConstants.KEY_ESCAPE;
			case "Enter" -> InputConstants.KEY_RETURN;
			case "Backspace" -> InputConstants.KEY_BACKSPACE;
			case "Delete" -> InputConstants.KEY_DELETE;
			case "Home" -> InputConstants.KEY_HOME;
			case "End" -> InputConstants.KEY_END;
			case "ArrowUp" -> InputConstants.KEY_UP;
			case "ArrowDown" -> InputConstants.KEY_DOWN;
			case "ArrowLeft" -> InputConstants.KEY_LEFT;
			case "ArrowRight" -> InputConstants.KEY_RIGHT;
			default -> 0;
		};
	}

	/** O que a tecla escreve, para atalhos como Ctrl+A. */
	private static int simbolo(String nome, int tecla) {
		if (nome.startsWith("Key")) return Character.toLowerCase(nome.charAt(3));
		return nome.startsWith("Digit") ? nome.charAt(5) : tecla | 0x40000000;
	}
}
