package dev.golemmc.cliente.mixin;

import com.mojang.blaze3d.platform.InputConstants;
import com.mojang.blaze3d.platform.Window;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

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
}
