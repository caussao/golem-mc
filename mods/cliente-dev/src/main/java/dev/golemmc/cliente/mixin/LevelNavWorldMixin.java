package dev.golemmc.cliente.mixin;

import net.minecraft.tags.BlockTags;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Pseudo;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * O navegador do MCPFabric contorna baú e fornalha, que têm dados próprios, mas cava através da cama e da
 * bancada, que não têm: saindo da base, ele destruía a cama do Golem. Aqui elas também contam como parede.
 */
@Pseudo
@Mixin(targets = "dev.mcpfabric.client.nav.LevelNavWorld", remap = false)
abstract class LevelNavWorldMixin {
	@Redirect(method = "classify", at = @At(value = "INVOKE", target = "Lnet/minecraft/world/level/block/state/BlockState;hasBlockEntity()Z"), require = 0)
	private boolean golem$movel(BlockState estado) {
		return estado.hasBlockEntity() || estado.is(BlockTags.BEDS) || estado.is(Blocks.CRAFTING_TABLE);
	}
}
