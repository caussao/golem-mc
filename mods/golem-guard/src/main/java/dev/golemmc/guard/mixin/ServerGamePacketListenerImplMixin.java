package dev.golemmc.guard.mixin;

import dev.golemmc.guard.GolemGuard;
import net.minecraft.network.chat.LastSeenMessages;
import net.minecraft.network.protocol.game.ServerboundChatCommandSignedPacket;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.network.ServerGamePacketListenerImpl;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Os dois caminhos por onde um comando do jogador chega, já na thread do servidor. */
@Mixin(ServerGamePacketListenerImpl.class)
abstract class ServerGamePacketListenerImplMixin {
	@Shadow
	public ServerPlayer player;

	@Inject(method = "performUnsignedChatCommand", at = @At("HEAD"), cancellable = true)
	private void golemGuard$unsigned(String command, CallbackInfo ci) {
		golemGuard$intercept(command, ci);
	}

	@Inject(method = "performSignedChatCommand", at = @At("HEAD"), cancellable = true)
	private void golemGuard$signed(ServerboundChatCommandSignedPacket packet, LastSeenMessages lastSeen, CallbackInfo ci) {
		golemGuard$intercept(packet.command(), ci);
	}

	private void golemGuard$intercept(String command, CallbackInfo ci) {
		if (GolemGuard.isGolem(player.getUUID())) {
			ci.cancel();
			GolemGuard.handleCommand(player, command);
		} else if (GolemGuard.isRequest(command)) {
			ci.cancel();
			GolemGuard.handleRequest(player, command);
		}
	}
}
