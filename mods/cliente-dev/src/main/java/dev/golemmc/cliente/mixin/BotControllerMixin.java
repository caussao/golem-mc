package dev.golemmc.cliente.mixin;

import net.minecraft.client.player.LocalPlayer;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.block.state.BlockState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Pseudo;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * Ao abrir caminho, o MCPFabric quebra com o que estiver na mão quando nada é mais rápido: folha com o
 * machado, por exemplo, que se gasta à toa. Aqui a ferramenta só fica se ela ajudar mesmo.
 */
@Pseudo
@Mixin(targets = "dev.mcpfabric.client.BotController", remap = false)
abstract class BotControllerMixin {
	/** Abaixo disto (a espada na folha dá 1,5) o ganho não paga o desgaste. */
	private static final float AJUDA = 1.6F;

	@Inject(method = "bestTool", at = @At("RETURN"), cancellable = true, require = 0)
	private static void golem$pouparFerramenta(LocalPlayer p, BlockState state, CallbackInfoReturnable<Integer> cir) {
		Inventory inv = p.getInventory();
		ItemStack escolhida = inv.getItem(cir.getReturnValue());
		if (!escolhida.isDamageableItem() || state.requiresCorrectToolForDrops() || escolhida.getDestroySpeed(state) >= AJUDA) return;
		for (int slot = 8; slot >= 0; slot--) {
			if (!inv.getItem(slot).isDamageableItem()) {
				cir.setReturnValue(slot);
				return;
			}
		}
	}
}
