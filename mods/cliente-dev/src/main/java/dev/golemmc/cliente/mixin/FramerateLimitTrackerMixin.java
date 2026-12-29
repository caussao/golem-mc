package dev.golemmc.cliente.mixin;

import com.mojang.blaze3d.platform.FramerateLimitTracker;
import com.mojang.blaze3d.platform.FramerateLimitTracker.FramerateThrottleReason;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * Sem ninguém no teclado, o jogo cai para 30 quadros por segundo depois de 1 minuto e para 10 depois de
 * 10 minutos. Cada pedido do Golem espera um quadro: ele ficaria seis vezes mais lento só com o tempo.
 */
@Mixin(FramerateLimitTracker.class)
abstract class FramerateLimitTrackerMixin {
	@Inject(method = "getThrottleReason", at = @At("RETURN"), cancellable = true)
	private void golem$semSono(CallbackInfoReturnable<FramerateThrottleReason> cir) {
		FramerateThrottleReason r = cir.getReturnValue();
		if (r == FramerateThrottleReason.SHORT_AFK || r == FramerateThrottleReason.LONG_AFK || r == FramerateThrottleReason.WINDOW_ICONIFIED) {
			cir.setReturnValue(FramerateThrottleReason.NONE);
		}
	}
}
