package dev.golemmc.cliente.mixin;

import net.minecraft.util.thread.BlockableEventLoop;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Invoker;

/** A fila de pedidos do jogo, que só ele mesmo abre. */
@Mixin(BlockableEventLoop.class)
public interface FilaMixin {
	@Invoker("pollTask")
	boolean golem$atenderUm();
}
