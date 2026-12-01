import { useEffect, useState } from "react";
import { subscribeFarmPeers } from "./farmPresence";
import { leaveHub, subscribeHubPeers } from "./hubClient";

/** Subscribes to hub and farm peers for the data attributes and rendering. */
export function useFarmPeers() {
	const [hubPeers, setHubPeers] = useState<string[]>([]);
	const [farmPeers, setFarmPeers] = useState<string[]>([]);

	useEffect(() => {
		const unsubHub = subscribeHubPeers(setHubPeers);
		const unsubFarm = subscribeFarmPeers(setFarmPeers);
		return () => {
			unsubHub();
			unsubFarm();
			leaveHub();
		};
	}, []);

	return { hubPeers, farmPeers };
}
