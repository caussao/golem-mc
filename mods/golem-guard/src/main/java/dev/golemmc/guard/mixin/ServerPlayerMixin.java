package dev.golemmc.guard.mixin;

import dev.golemmc.guard.GolemGuard;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.permissions.PermissionSet;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * O Golem nunca tem permissões, mesmo se alguém der OP a ele. Cobre o que não passa por comando
 * digitado, como trocar o modo de jogo pelo atalho do cliente ou editar blocos de comando.
 */
@Mixin(ServerPlayer.class)
abstract class ServerPlayerMixin {
	@Inject(method = "permissions", at = @At("HEAD"), cancellable = true)
	private void golemGuard$none(CallbackInfoReturnable<PermissionSet> cir) {
		if (GolemGuard.isGolem(((ServerPlayer) (Object) this).getUUID())) {
			cir.setReturnValue(PermissionSet.NO_PERMISSIONS);
		}
	}
}
