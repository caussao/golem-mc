package dev.golemmc.cliente.mixin;

import com.google.gson.JsonObject;
import dev.golemmc.cliente.Controle;
import java.util.concurrent.TimeUnit;
import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Pseudo;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** O pedido `golem.controle` chega pela mesma porta dos outros, que já conferiu o segredo. */
@Pseudo
@Mixin(targets = "dev.mcpfabric.bridge.RpcRouter", remap = false)
abstract class RpcRouterMixin {
	@Inject(method = "dispatch", at = @At("HEAD"), cancellable = true, require = 0)
	private void golem$controle(String metodo, JsonObject pedido, CallbackInfoReturnable<JsonObject> cir) {
		if (!"golem.controle".equals(metodo)) return;
		JsonObject r = new JsonObject();
		try {
			r.add("result", Minecraft.getInstance().submit(() -> Controle.atender(pedido)).get(5, TimeUnit.SECONDS));
			r.addProperty("ok", true);
		} catch (Exception e) {
			Throwable causa = e.getCause() != null ? e.getCause() : e;
			JsonObject erro = new JsonObject();
			erro.addProperty("code", "controle");
			erro.addProperty("message", String.valueOf(causa.getMessage()));
			r.addProperty("ok", false);
			r.add("error", erro);
		}
		cir.setReturnValue(r);
	}
}
