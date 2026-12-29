package dev.golemmc.cliente.mixin;

import java.util.concurrent.locks.LockSupport;
import net.minecraft.client.FramerateLimiter;
import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * Entre um quadro e outro o jogo dorme, e cada pedido do Golem esperava o quadro seguinte: menos quadros, Golem mais
 * lento. Um pedido novo já acorda o jogo; aqui ele é atendido na hora, e o jogo volta a dormir o que faltava.
 */
@Mixin(FramerateLimiter.class)
abstract class FramerateLimiterMixin {
	@Redirect(method = "limitDisplayFPS", at = @At(value = "INVOKE", target = "Ljava/util/concurrent/locks/LockSupport;parkNanos(J)V"))
	private static void golem$atenderEnquantoDorme(long nanos) {
		LockSupport.parkNanos(nanos);
		FilaMixin fila = (FilaMixin) (Object) Minecraft.getInstance();
		while (fila.golem$atenderUm()) { }
	}
}
