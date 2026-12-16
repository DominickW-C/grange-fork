import type * as ex from "excalibur";
import type { HubArea } from "../../shared/types";
import type { WalkObstacle } from "./walkCollisions";

export type WorldArea =
	| "Farm"
	| "Corn Maze"
	| "Marketplace"
	| "Casino"
	| "Livestock Market"
	| "Bank";

export type WorldSceneName =
	| "farm-map"
	| "corn-maze"
	| "marketplace"
	| "casino"
	| "livestock-market"
	| "bank";

export interface SceneSpawn {
	x: number;
	y: number;
}

export interface SceneInteraction {
	position: ex.Vector;
	prompt: string;
	/** How close the player must stand for the prompt to show. Defaults to
	 * MAX_INTERACTION_DISTANCE; large objects may declare a wider reach. */
	radius?: number;
	/** Controls whether the prompt shows; omit to always allow. */
	canInteract?: () => boolean;
	/** Only reachable while the player is mounted (the ride home, for example). */
	mountedOnly?: boolean;
	/** Travel to another scene when pressed. Omit for an in-place action. */
	destination?: WorldSceneName;
	destinationSpawn?: SceneSpawn;
	/** When true, the destination's train plays its arrival animation. */
	trainArriving?: boolean;
	/** Runs after the interaction starts but before scene travel, e.g. to play
	 * the train's departure animation. */
	onTravel?: () => Promise<void>;
	/** Runs instead of scene travel when the interaction is triggered. */
	action?: () => void;
}

export interface SceneActivationData {
	spawn?: SceneSpawn;
	/** Set by a train trip so the arriving scene slides the train in. */
	trainArriving?: boolean;
}

export interface WalkingSceneOptions {
	area: WorldArea;
	spawn: ex.Vector;
	interactions: SceneInteraction[];
	obstacles: WalkObstacle[];
	/** Shared hub areas show other players; leave unset for private scenes. */
	hubArea?: HubArea | null;
	onAreaChange: (area: WorldArea) => void;
	onPromptChange: (prompt: string | null) => void;
	/** Reports the local player's world position as it moves (throttled), so
	 * the page can expose it to tests and tooling. */
	onPlayerPosition?: (position: { x: number; y: number }) => void;
	/** Right edge of the walkable world; omit for the default map width. */
	worldWidth?: number;
	/** Top edge and bottom edge of the walkable world. */
	worldMinX?: number;
	worldHeight?: number;
	worldMinY?: number;
}
