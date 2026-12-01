import type * as ex from "excalibur";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { chatAvailable } from "../chat/chatAvailability";
import { useChatRoom } from "../chat/useChatRoom";
import { Hud } from "../inventory/Hud";
import { InventoryPanel } from "../inventory/InventoryPanel";
import { farmToolForItem } from "../inventory/items";
import { useNotificationStore } from "../notifications/notificationStore";
import { PauseMenu } from "../pause/PauseMenu";
import { usePauseStore } from "../pause/pauseStore";
import { emitLeaveFarm, emitPauseFarmVisit, emitVisitFarm } from "../socket";
import { useGameStore } from "../store";
import "../inventory/inventory.css";
import { useInventoryStore } from "../inventory/inventoryStore";
import { useInventoryKeys } from "../inventory/useInventoryKeys";
import { useInventoryPersistence } from "../inventory/useInventoryPersistence";
import type { BankDesk, BankScene } from "./BankScene";
import { BankWindow } from "./BankWindow";
import { type CasinoOverlay, CasinoOverlays } from "./CasinoOverlays";
import type { CasinoScene } from "./CasinoScene";
import { ComboCounter } from "./ComboCounter";
import type { FarmMapScene } from "./FarmMapScene";
import { FarmStatusHud } from "./FarmStatusHud";
import { FishingOverlay } from "./FishingOverlay";
import type { FarmHudSnapshot } from "./farmHud";
import "./farmMap.css";
import { HouseMenu } from "./HouseMenu";
import { useFarmPeers } from "./useFarmPeers";
import { LightingOverlay } from "./LightingOverlay";
import type { LivestockMarketScene } from "./LivestockMarketScene";
import { LivestockPurchaseOverlay } from "./LivestockPurchaseOverlay";
import type { MarketplaceScene } from "./MarketplaceScene";
import { MarketWindow } from "./MarketWindow";
import { MARKETS } from "./marketData";
import { NpcTradeWindow } from "./NpcTradeWindow";
import { SleepVoteToast } from "./SleepVoteToast";
import { TravelMenu } from "./TravelMenu";
import { useBarnReconcile } from "./useBarnReconcile";
import { useFarmMarket } from "./useFarmMarket";
import {
	useFarmItemNotices,
	useFarmObjectInventory,
} from "./useFarmObjectInventory";
import { useHouseMenu } from "./useHouseMenu";
import { useLivestockPurchase } from "./useLivestockPurchase";
import { useNpcTrade } from "./useNpcTrade";
import { useWelcomeNotice } from "./useWelcomeNotice";
import { useWorldEngine } from "./useWorldEngine";
import { useWorldTravel } from "./useWorldTravel";
import type { WorldArea } from "./WalkingScene";

const INITIAL_HUD: FarmHudSnapshot = { tomatoes: 0, message: "Hoe: click or drag on grass to till.", hovered: null, player: { x: 0, y: 0 } };

export default function FarmMap() {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const engineRef = useRef<ex.Engine | null>(null);
	const [gameEngine, setGameEngine] = useState<ex.Engine | null>(null);
	useInventoryKeys();
	const sceneRef = useRef<FarmMapScene | null>(null);
	const marketSceneRef = useRef<MarketplaceScene | null>(null);
	const casinoRef = useRef<CasinoScene | null>(null);
	const livestockRef = useRef<LivestockMarketScene | null>(null);
	const bankRef = useRef<BankScene | null>(null);
	const username = useGameStore((s) => s.username);
	const farm = useGameStore((s) => s.activeFarm);
	const selectedHotbar = useInventoryStore((s) => s.selectedHotbar);
	const heldItem = useInventoryStore(
		(s) => s.hotbar[s.selectedHotbar]?.itemId ?? null,
	);
	const heldTool = farmToolForItem(heldItem);
	const setInventoryOpen = useInventoryStore((s) => s.setInventoryOpen);
	const inventoryHydrated = useInventoryStore((s) => s.inventoryHydrated);
	const pushNotice = useNotificationStore((s) => s.push);
	const { paused, setPaused } = usePauseStore();
	const { owner } = useParams<{ owner?: string }>();
	const navigate = useNavigate();
	const [hud, setHud] = useState<FarmHudSnapshot>(INITIAL_HUD);

	const target = owner ?? username;
	const isOwner = target === username;
	const [area, setArea] = useState<WorldArea>("Farm");
	useChatRoom(area);
	const {
		market,
		marketMessage,
		setMarket,
		setMarketMessage,
		closeMarket,
		itemControls,
	} = useFarmMarket(target, isOwner);

	useEffect(() => {
		if (!target) return;

		const onFarm = area === "Farm";
		// The farm snapshot feeds the HUD and `data-world-ready` even when the
		// world boots into a hub, so join it first and only then decide whether
		// the player should publish farm presence.
		emitVisitFarm(
			target,
			(res) => {
				if (!res.ok) navigate("/dashboard", { replace: true });
			},
			onFarm,
		);
		if (!onFarm) emitPauseFarmVisit();
	}, [target, area, navigate]);

	// Unmounting the world must clear the active farm and presence.
	useEffect(() => () => emitLeaveFarm(), []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: fires on slot change by design
	useEffect(() => {
		sceneRef.current?.setHeldTool(heldTool);
		sceneRef.current?.noteHotbarSwap();
	}, [heldTool, selectedHotbar]);

	useFarmItemNotices(heldItem);

	useFarmObjectInventory(farm, isOwner);

	// Keep the local inventory's produce in sync with the authoritative barn.
	useBarnReconcile(farm?.barn ?? null, isOwner);

	// Persist the signed-in account's layout after any local inventory change.
	// The visited farm may belong to someone else; the save is scoped by session.
	useInventoryPersistence(inventoryHydrated, username);

	const [travelPrompt, setTravelPrompt] = useState<string | null>(null);
	const { hubPeers, farmPeers } = useFarmPeers();
	const [casinoOverlay, setCasinoOverlay] = useState<CasinoOverlay | null>(
		null,
	);
	const [bankDesk, setBankDesk] = useState<BankDesk | null>(null);
	const livestock = useLivestockPurchase(isOwner, username);
	const { select: selectAnimal, setMessage: setLivestockMessage } = livestock;
	const [fishingOpen, setFishingOpen] = useState(false);
	const [engineReady, setEngineReady] = useState(false);
	const { houseOpen, openHouseMenu, closeHouseMenu } = useHouseMenu(sceneRef);
	const {
		status: npcStatus,
		npcOpen,
		npcMessage,
		npcThanks,
		npcBusy,
		openNpc,
		closeNpc,
		acknowledgeIntro,
		dismissThanks,
		sell: sellToNpc,
		buySeeds: buyNpcSeeds,
	} = useNpcTrade(sceneRef, target, isOwner);
	const { openFarmTravelMenu, openMarketplaceTravelMenu } = useWorldTravel({
		target,
		username,
		sceneRef,
		marketRef: marketSceneRef,
		engineRef,
	});

	useWorldEngine({
		canvasRef,
		engineRef,
		sceneRef,
		marketSceneRef,
		casinoRef,
		livestockRef,
		bankRef,
		target,
		isOwner,
		setTravelPrompt,
		setArea,
		setHud,
		setEngineReady,
		setMarket,
		setMarketMessage,
		selectAnimal,
		setLivestockMessage,
		setBankDesk,
		setCasinoOverlay,
		setFishingOpen,
		openHouseMenu,
		openNpcTrade: openNpc,
		openFarmTravelMenu,
		openMarketplaceTravelMenu,
		onEngineChange: setGameEngine,
	});

	// Route farm hints and errors into the bottom-left feed.
	useEffect(() => {
		if (hud.message) pushNotice(hud.message, "system");
	}, [hud.message, pushNotice]);

	useWelcomeNotice(target, isOwner);

	// Leaving the world closes any open overlay so re-entry starts fresh.
	useEffect(() => {
		return () => {
			setPaused(false);
			setInventoryOpen(false);
			setFishingOpen(false);
			closeHouseMenu();
		};
	}, [setPaused, setInventoryOpen, closeHouseMenu]);

	const handleCloseMarket = () => {
		closeMarket();
		marketSceneRef.current?.setPaused(false);
	};
	const closeCasinoOverlay = () => {
		casinoRef.current?.setPaused(false);
		setCasinoOverlay(null);
	};
	function closeLivestockPurchase() {
		if (livestock.busy) return;
		livestockRef.current?.setPaused(false);
		livestock.select(null);
		livestock.setMessage(null);
	}
	const closeBank = () => {
		bankRef.current?.setPaused(false);
		setBankDesk(null);
	};
	const closeFishing = () => {
		sceneRef.current?.setOverlayPaused(false);
		setFishingOpen(false);
	};

	// The farm channel join is what sets `farm`; until it lands, an action would
	// be dropped by emitFarmAction, so the world isn't interactive yet.
	const worldReady =
		engineReady && farm !== null && (!isOwner || inventoryHydrated);

	// DOM windows that own the screen also own Enter, so chat stays closed.
	const chatEnabled = chatAvailable(
		market,
		casinoOverlay,
		bankDesk,
		livestock.pen,
		fishingOpen,
		houseOpen,
		npcOpen,
	);

	return (
		<main
			className="farm-map-page"
			data-world-ready={worldReady ? "true" : "false"}
			data-player-x={Math.round(hud.player.x)}
			data-player-y={Math.round(hud.player.y)}
			data-hub-peers={hubPeers.join(",")}
			data-farm-peers={farmPeers.join(",")}
			data-npc-stage={npcStatus?.stage ?? "none"}
			data-sprinklers={(farm?.sprinklers ?? [])
				.map((s) => `${s.x},${s.y}`)
				.join(";")}
		>
			<canvas
				ref={canvasRef}
				className="farm-map-canvas"
				aria-label={`${area} map. Use WASD or arrow keys to walk.`}
			/>
			<LightingOverlay
				engine={gameEngine}
				area={area}
				gameCanvasRef={canvasRef}
			/>
			{market && (
				<MarketWindow
					market={MARKETS[market]}
					controls={itemControls}
					message={marketMessage}
					onClose={handleCloseMarket}
				/>
			)}
			{livestock.pen && (
				<LivestockPurchaseOverlay
					pen={livestock.pen}
					owned={farm?.animals?.[livestock.pen.id] ?? 0}
					isOwner={isOwner}
					busy={livestock.busy}
					message={livestock.message}
					onBuy={livestock.buy}
					onClose={closeLivestockPurchase}
				/>
			)}
			{bankDesk && (
				<BankWindow desk={bankDesk} isOwner={isOwner} onClose={closeBank} />
			)}
			{travelPrompt && (
				<div
					className={`farm-map-travel-prompt${travelPrompt.includes("closed") ? " farm-map-travel-prompt-closed" : ""}`}
					data-testid="travel-prompt"
				>
					{travelPrompt}
				</div>
			)}
			{area === "Farm" && <FarmStatusHud hud={hud} />}
			{!market && (!isOwner || inventoryHydrated) && (
				<Hud
					tiles={farm?.tiles.length ?? 0}
					hovered={hud.hovered}
					chatEnabled={chatEnabled}
				/>
			)}
			<ComboCounter />
			<InventoryPanel />
			<SleepVoteToast />
			{paused && <PauseMenu />}
			{houseOpen && isOwner && farm && (
				<HouseMenu owner={target ?? ""} farm={farm} onClose={closeHouseMenu} />
			)}
			{npcOpen && npcStatus && (
				<NpcTradeWindow
					status={npcStatus}
					barn={farm?.barn ?? {}}
					message={npcMessage}
					thanks={npcThanks}
					busy={npcBusy}
					onClose={closeNpc}
					onAcknowledge={acknowledgeIntro}
					onDismissThanks={dismissThanks}
					onSell={sellToNpc}
					onBuySeeds={buyNpcSeeds}
				/>
			)}
			<TravelMenu />
			{fishingOpen && <FishingOverlay onClose={closeFishing} />}
			<CasinoOverlays open={casinoOverlay} onClose={closeCasinoOverlay} />
		</main>
	);
}
