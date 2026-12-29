package dev.golemmc.guard.mixin;

import com.llamalad7.mixinextras.injector.ModifyExpressionValue;
import dev.golemmc.guard.GolemGuard;
import net.minecraft.client.multiplayer.ClientHandshakePacketListenerImpl;
import net.minecraft.network.Connection;
import net.minecraft.network.DisconnectionDetails;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * O jogo só tolera a falta de conta em mundos clicados na lista "LAN". O do Golem abre direto pelo
 * endereço, e desistiria antes mesmo de perguntar ao dono do mundo.
 */
@Mixin(ClientHandshakePacketListenerImpl.class)
abstract class ClientHandshakePacketListenerImplMixin {
	@Shadow
	@Final
	private Connection connection;

	@ModifyExpressionValue(method = "lambda$handleKey$0",
			at = @At(value = "INVOKE", target = "Lnet/minecraft/client/multiplayer/ServerData;isLan()Z"))
	private boolean golemGuard$lan(boolean lan) {
		return lan || GolemGuard.joinsAsLan(connection.getRemoteAddress());
	}

	/** O jogo só mostra o motivo na tela; o programa do Golem precisa dele no log. */
	@Inject(method = "onDisconnect", at = @At("HEAD"))
	private void golemGuard$reason(DisconnectionDetails details, CallbackInfo ci) {
		GolemGuard.logRefusal(details.reason());
	}
}
