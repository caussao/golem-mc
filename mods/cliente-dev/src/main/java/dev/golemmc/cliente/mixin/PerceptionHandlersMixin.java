package dev.golemmc.cliente.mixin;

import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Pseudo;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** Quem joga olha para o céu e sabe a hora; o MCPFabric não a informa. Aqui ela vai junto com os dados da sessão. */
@Pseudo
@Mixin(targets = "dev.mcpfabric.client.handlers.PerceptionHandlers", remap = false)
abstract class PerceptionHandlersMixin {
	@Inject(method = "sessionInfo", at = @At("RETURN"), require = 0)
	private static void golem$hora(CallbackInfoReturnable<JsonObject> cir) {
		var mundo = Minecraft.getInstance().level;
		if (mundo != null) cir.getReturnValue().addProperty("clockTime", Math.floorMod(mundo.getOverworldClockTime(), 24000L));
	}
}
