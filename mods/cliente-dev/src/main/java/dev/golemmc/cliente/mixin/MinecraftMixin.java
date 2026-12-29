package dev.golemmc.cliente.mixin;

import dev.golemmc.cliente.Controle;
import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** Com uma pessoa no controle, o jogo se comporta como se a janela dele estivesse em uso. */
@Mixin(Minecraft.class)
abstract class MinecraftMixin {
	@Inject(method = "isWindowActive", at = @At("HEAD"), cancellable = true)
	private void golem$emUso(CallbackInfoReturnable<Boolean> cir) {
		if (Controle.ligado()) cir.setReturnValue(true);
	}

	@Inject(method = "tick", at = @At("HEAD"))
	private void golem$conferir(CallbackInfo ci) {
		Controle.conferir((Minecraft) (Object) this);
	}
}
