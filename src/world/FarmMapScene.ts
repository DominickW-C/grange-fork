import * as ex from "excalibur";
import type { FarmToolId } from "../../shared/farm";
import { farmToolForItem } from "../inventory/items";
import { isNightNow, useGameStore } from "../store";
import { AnimalLayer } from "./AnimalLayer";
import { AnimalPlacementPreview } from "./AnimalPlacementPreview";
import { BlockRegistry } from "./blocking";
import { useComboStore } from "./comboStore";
import { CropLayer } from "./cropLayer";
import { FarmBarn } from "./FarmBarn";
import { FarmPlacementPreview } from "./FarmPlacementPreview";
import { FarmTravel } from "./FarmTravel";
import { FencePlacementPreview } from "./FencePlacementPreview";
import { performFarmAction } from "./farmActionRunner";
import { ComboController } from "./farmCombo";
import { playFarmerAction } from "./farmerSprite";
import { FarmFishing } from "./farmFishing";
import type { FarmHudSnapshot } from "./farmHud";
import { FarmNpc } from "./farmNpc";
import { FarmPropLayer } from "./farmPropLayer";
import { FarmRider } from "./farmRider";
import { canOpenFarmEmotes, FarmEmotes } from "./farmSceneEmotes";
import { FarmSceneHud } from "./farmSceneHud";
import { pauseFarmScene } from "./farmScenePause";
import { FarmScenePresence } from "./farmScenePresence";
import { createFarmPlayer, syncFarmLayers } from "./farmSceneSetup";
import { FarmTileSync } from "./farmSceneTiles";
import {
	clearFarmPlacements,
	createFarmToolInput,
	type FarmUpdateRefs,
	runFarmPreUpdate,
} from "./farmSceneUpdate";
import { addFarmBridge, buildTerrain } from "./farmTerrain";
import type { FarmToolInput } from "./farmToolInput";
import { selectedFarmItem } from "./fenceActions";
import { FenceLayer } from "./fenceRendering";
import { FrameClock } from "./frameClock";
import { HorseRiding } from "./horseRiding";
import { InputManager } from "./InputManager";
import { MAP_HEIGHT, MAP_WIDTH, props } from "./mapData";
import { useNpcStore } from "./npcStore";
import { SprinklerPlacementPreview } from "./SprinklerPlacementPreview";
import { farmWalkObstacles, setFarmLandLevel } from "./sceneObstacles";
import { SprinklerLayer } from "./sprinklerRendering";
import { StorylineSign } from "./storylineSign";
import { SweepFx } from "./sweepFx";
import { findTrainRest, TrainController } from "./train";
import { farmTrainOptions } from "./trainOptions";
import type { SceneActivationData, WorldArea } from "./WalkingScene";

export class FarmMapScene extends ex.Scene<SceneActivationData> {
	onFarmUpdate: ((snapshot: FarmHudSnapshot) => void) | null = null;

	private inputManager!: InputManager;
	private player!: ex.Actor;
	private sheet!: ex.SpriteSheet;
	private terrain!: ex.TileMap;
	private tileSync!: FarmTileSync;
	private travelingToMaze = false;
	private readonly crops = new CropLayer(this);
	private readonly sweepFx = new SweepFx(this);
	private readonly combo = new ComboController();
	private readonly blocks = new BlockRegistry();
	private readonly fences = new FenceLayer(this, this.blocks);
	private readonly farmProps = new FarmPropLayer(this, this.blocks);
	private readonly placement = new FarmPlacementPreview(this, this.farmProps);
	private readonly fencePlacement = new FencePlacementPreview(this);
	private readonly sprinklers = new SprinklerLayer(this);
	private readonly animals = new AnimalLayer(this, () => this.isOwner);
	private readonly animalPlacement = new AnimalPlacementPreview(this);
	private readonly sprinklerPlacement = new SprinklerPlacementPreview(this);
	private toolInput!: FarmToolInput;
	private readonly hud = new FarmSceneHud((s) => this.onFarmUpdate?.(s));
	private deactivated = false;
	private readonly travel: FarmTravel;
	private readonly riding: HorseRiding;
	private readonly barn: FarmBarn;
	private readonly fishing: FarmFishing;
	private npc?: FarmNpc;
	private train!: TrainController;
	private sign!: StorylineSign;
	private presence?: FarmScenePresence;
	private rider!: FarmRider;
	private emotes!: FarmEmotes;
	private paused = false;
	private updateRefs!: FarmUpdateRefs;
	/** Wall-clock gameplay step; see `frameClock.ts`. */
	private readonly frameClock = new FrameClock();

	constructor(
		private readonly owner: string,
		private readonly isOwner: boolean,
		onPromptChange: (prompt: string | null) => void,
		onAreaChange: (area: WorldArea) => void,
		onFish: () => void,
		private readonly onOpenHouse: () => void,
		private readonly onTalkToNpc: () => void,
		private readonly onOpenBrewery: () => void,
		private readonly onOpenSign: () => void,
		onOpenTravel: () => void,
		private readonly onOpenSignTravel?: () => void,
	) {
		super();
		this.fishing = new FarmFishing(isOwner, onFish, (prompt) =>
			onPromptChange(prompt),
		);
		this.travel = new FarmTravel(
			(p) => this.fishing.setTravelPrompt(p),
			onAreaChange,
			onOpenTravel,
			isOwner,
			isNightNow,
		);
		this.riding = new HorseRiding((prompt) =>
			this.fishing.setRidePrompt(prompt),
		);
		this.barn = new FarmBarn(isOwner);
	}

	override onInitialize(engine: ex.Engine): void {
		this.backgroundColor = ex.Color.fromHex("#79a44d");
		this.inputManager = new InputManager();

		const terrain = buildTerrain(
			useGameStore.getState().activeFarm?.land_level ?? 0,
		);
		this.sheet = terrain.sheet;
		this.terrain = terrain.tileMap;
		this.add(this.terrain);
		addFarmBridge(this);

		this.tileSync = new FarmTileSync({
			terrain: this.terrain,
			sheet: this.sheet,
			crops: this.crops,
		});

		// Populate saved farm props and their collision/tool footprints.
		const farm = useGameStore.getState().activeFarm;
		setFarmLandLevel(farm?.land_level ?? 0);
		syncFarmLayers(
			this.blocks,
			this.farmProps,
			this.fences,
			this.sprinklers,
			this.animals,
			farm,
			farm?.has_train !== false,
		);
		this.tileSync.syncLandLevel(farm);

		// The train is animated separately from the static prop layer. Its
		// engine and cargo come from the farm snapshot, so upgrades show here.
		this.train = new TrainController(
			findTrainRest(props),
			this,
			farmTrainOptions(),
		);
		this.sign = new StorylineSign(this);

		this.player = createFarmPlayer(this);
		this.rider = new FarmRider(
			this,
			this.player,
			this.riding,
			this.inputManager,
		);
		this.presence = new FarmScenePresence(this, this.player, (t) =>
			this.hud.report(t),
		);
		this.npc = new FarmNpc(this);
		this.emotes = new FarmEmotes(this.player, () =>
			canOpenFarmEmotes(
				this.paused,
				this.fishing.isPaused,
				this.train.isParked(),
			),
		);

		// Populate the grazing horses.
		this.riding.spawn(this, farmWalkObstacles);

		this.updateRefs = {
			owner: this.owner,
			isOwner: this.isOwner,
			player: this.player,
			camera: this.camera,
			blocks: this.blocks,
			farmProps: this.farmProps,
			fences: this.fences,
			sprinklers: this.sprinklers,
			animals: this.animals,
			placement: this.placement,
			fencePlacement: this.fencePlacement,
			sprinklerPlacement: this.sprinklerPlacement,
			animalPlacement: this.animalPlacement,
			tileSync: this.tileSync,
			train: this.train,
			travel: this.travel,
			barn: this.barn,
			fishing: this.fishing,
			riding: this.riding,
			npc: this.npc,
			sign: this.sign,
			presence: this.presence,
			rider: this.rider,
			emotes: this.emotes,
			hud: this.hud,
			combo: this.combo,
			sweepFx: this.sweepFx,
			onTalkToNpc: this.onTalkToNpc,
			onOpenHouse: this.onOpenHouse,
			onOpenBrewery: this.onOpenBrewery,
			onOpenSign: this.onOpenSign,
			onOpenSignTravel: this.onOpenSignTravel,
			performAction: (c, r) => this.performAction(c, r),
		};
		this.toolInput = createFarmToolInput(
			this.updateRefs,
			() => this.deactivated,
		);
		this.toolInput.attach(engine);
		engine.input.pointers.primary.on("down", () =>
			playFarmerAction(this.player),
		);

		this.camera.pos = ex.vec(MAP_WIDTH / 2, MAP_HEIGHT / 2);
		this.setHeldTool(farmToolForItem(selectedFarmItem()));
	}

	setHeldTool(tool: FarmToolId | null): void {
		this.hud.setTool(tool);
	}

	/** The hotbar reports a slot change so the combo tracker grants its grace. */
	noteHotbarSwap(): void {
		this.combo.noteHotbarSwap();
	}

	override onActivate(
		context: ex.SceneActivationContext<SceneActivationData>,
	): void {
		if (this.deactivated) this.inputManager = new InputManager();
		this.deactivated = false;
		this.paused = false;
		this.travelingToMaze = false;
		this.frameClock.reset();
		this.travel.activate();
		if (context.data?.spawn) {
			this.player.pos = ex.vec(context.data.spawn.x, context.data.spawn.y);
		}
		const hasTrain = useGameStore.getState().activeFarm?.has_train !== false;
		this.train.setVisible(hasTrain);
		this.train.reset(context.data?.trainArriving ?? false);
		this.sign.syncVisibility(hasTrain, useNpcStore.getState().status?.stage);
		this.presence?.update(0);
		this.emotes.attach();
	}

	override onPreUpdate(engine: ex.Engine, _delta: number): void {
		const step = this.frameClock.step();
		if (
			runFarmPreUpdate(engine, step, this.updateRefs, {
				paused: this.paused,
				travelingToMaze: this.travelingToMaze,
				inputManager: this.inputManager,
			})
		) {
			this.travelingToMaze = true;
		}
	}

	/** Freezes the scene while the fishing overlay is open. */
	setOverlayPaused(paused: boolean): void {
		this.paused = paused;
		this.fishing.setPaused(paused);
		pauseFarmScene(this.inputManager, this.player, paused);
	}

	/** Freezes movement while a farmhouse, brewery, or train-menu overlay is open. */
	setMenuPaused(paused: boolean): void {
		this.paused = paused;
		pauseFarmScene(this.inputManager, this.player, paused);
	}

	/** Plays the train's departure, resolving once it has left the screen. */
	async departTrain(): Promise<void> {
		if (!this.train.canBoard()) return;
		await new Promise<void>((resolve) => this.train.depart(resolve));
	}

	override onDeactivate(): void {
		this.deactivated = true;
		this.emotes.detach();
		clearFarmPlacements(this.updateRefs);
		this.toolInput?.clear();
		this.inputManager?.destroy();
		this.travel.deactivate();
		this.riding.deactivate(this.player);
		this.presence?.clear();
		useComboStore.getState().clearCombo();
	}

	private performAction(column: number, row: number): void {
		performFarmAction(this.owner, this.combo, this.sweepFx, column, row, {
			message: (text) => this.hud.report(text),
			shake: () => this.camera.shake(2, 2, 180),
		});
	}
}
