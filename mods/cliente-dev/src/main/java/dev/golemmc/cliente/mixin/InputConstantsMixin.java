package dev.golemmc.cliente.mixin;

import com.mojang.blaze3d.platform.InputConstants;
import com.mojang.blaze3d.platform.Window;
import dev.golemmc.cliente.Controle;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * O Golem não usa mouse. Sem isto, cada baú ou bancada que ele abre leva o cursor do computador para
 * o centro da janela dele, mesmo com outra janela em uso. O jogo continua achando que prendeu o mouse.
 */
@Mixin(InputConstants.class)
abstract class InputConstantsMixin {
	@Inject(method = {"grabMouse", "releaseMouse"}, at = @At("HEAD"), cancellable = true)
	private static void golem$deixarCursorEmPaz(Window window, double x, double y, CallbackInfo ci) {
		ci.cancel();
	}

	/** Shift no inventário e andar logo depois de fechá-lo: o jogo pergunta ao teclado do computador, que não é o de quem controla. */
	@Inject(method = "isKeyDown", at = @At("HEAD"), cancellable = true)
	private static void golem$tecladoDeQuemControla(int tecla, CallbackInfoReturnable<Boolean> cir) {
		if (Controle.ligado()) cir.setReturnValue(Controle.apertada(tecla));
	}
}
