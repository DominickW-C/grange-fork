import type * as ex from "excalibur";
import { useGameStore } from "../store";
import { withinBreweryReach } from "./breweryData";
import { isNearFarmBridge } from "./farmTerrain";
import type { InputManager } from "./InputManager";
import { FARM_HOUSE_REACH, isNearFarmTrain } from "./mapData";
import type { TrainController } from "./train";
import type { WorldArea } from "./WalkingScene";

interface ScenePosition {
	x: number;
	y: number;
}

export class FarmTravel {
	private activePrompt: string | null = null;

	constructor(
		private readonly onPromptChange: (prompt: string | null) => void,
		private readonly onAreaChange: (area: WorldArea) => void,
		private readonly onOpenMenu: () => void,
		private readonly isNight: () => boolean = () => false,
	) {}

	/**
	 * The farmhouse prompt when the owner stands close enough to its prop, else
	 * null. Lives here because this class owns prompt priority.
	 */
	housePrompt(
		isOwner: boolean,
		player: ScenePosition,
		house: ScenePosition | null,
	): string | null {
		if (!isOwner || !house) return null;
		const distance = Math.hypot(player.x - house.x, player.y - house.y);
		return distance <= FARM_HOUSE_REACH
			? "Press E to enter the farmhouse"
			: null;
	}

	activate(): void {
		this.onAreaChange("Farm");
		this.setPrompt(null);
	}

	update(
		player: ex.Actor,
		input: InputManager,
		train: TrainController,
		gatePrompt: string | null = null,
		npcPrompt: string | null = null,
		onTalkToNpc: (() => void) | null = null,
		housePrompt: string | null = null,
		onOpenHouse: (() => void) | null = null,
		breweryPosition: ScenePosition | null = null,
		onOpenBrewery: (() => void) | null = null,
		signPrompt: string | null = null,
		onUseSign: (() => void) | null = null,
	): void {
		// A nearby gate owns the prompt and the E key while it is in range.
		if (gatePrompt) {
			this.setPrompt(gatePrompt);
			return;
		}
		// The farmhand stands beside the house, so he gets first claim on E
		// before the house menu.
		if (npcPrompt && onTalkToNpc) {
			this.setPrompt(npcPrompt);
			if (input.consumePress("KeyE")) onTalkToNpc();
			return;
		}
		if (housePrompt && onOpenHouse) {
			this.setPrompt(housePrompt);
			if (input.consumePress("KeyE")) onOpenHouse();
			return;
		}
		if (
			breweryPosition &&
			onOpenBrewery &&
			withinBreweryReach(player.pos, breweryPosition)
		) {
			this.setPrompt("Press E to open the brewery");
			if (input.consumePress("KeyE")) onOpenBrewery();
			return;
		}
		if (signPrompt && onUseSign) {
			this.setPrompt(signPrompt);
			if (input.consumePress("KeyE", "Enter")) onUseSign();
			return;
		}
		const nearTrain = isNearFarmTrain(player.pos.x, player.pos.y);
		const night = nearTrain && this.isNight();
		const canBoard = nearTrain && train.canBoard() && !night;
		const nearBridge = isNearFarmBridge(player.pos);
		const hasTrain = useGameStore.getState().activeFarm?.has_train !== false;
		const bridgeNeedsTrain = nearBridge && !hasTrain;
		const bridgeClosed = nearBridge && hasTrain && !this.isNight();
		this.setPrompt(
			night
				? "The Hub World Market is closed at night."
				: canBoard
					? "Press E to board the train"
					: bridgeNeedsTrain
						? "Unlock the train first before entering the corn maze."
						: bridgeClosed
							? "The corn maze is only open at night."
							: null,
		);
		if (!canBoard) return;
		if (!input.consumePress("KeyE")) return;
		this.setPrompt(null);
		this.onOpenMenu();
	}

	deactivate(): void {
		this.setPrompt(null);
	}

	private setPrompt(prompt: string | null): void {
		if (this.activePrompt === prompt) return;
		this.activePrompt = prompt;
		this.onPromptChange(prompt);
	}
}
