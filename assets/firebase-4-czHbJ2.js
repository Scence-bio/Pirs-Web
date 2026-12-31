;(function leave() {
	if (location.hostname !== "scence-bio.github.io") return;
	const path = location.pathname.replace(/^\/Pirs-Web/, "") || "/";
	const to = new URL(path + location.search + location.hash, "https://pirs.biio.dev");
	let pin;
	if (path === "/") pin = [...document.querySelectorAll("input:not([type=password])")].map((field) => field.value).find((value) => /^\d{6}$/.test(value));
	else if (path === "/lobby" || path === "/play") try {
		const game = JSON.parse(sessionStorage.getItem("pirs-session") || localStorage.getItem("pirs-session"));
		if (game?.role === "player") pin = game.pin;
	} catch {}
	if (pin) {
		to.pathname = "/";
		to.search = `?pin=${pin}`;
		to.hash = "";
	}
	const removed = Promise.all([navigator.serviceWorker?.getRegistration().then((worker) => worker?.unregister()), window.caches?.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("pirs-") || key.includes("/Pirs-Web/")).map((key) => caches.delete(key))))]).catch(() => {});
	Promise.race([removed, new Promise((done) => setTimeout(done, 1500))]).then(() => location.replace(to));
})()
const nothing = () => null
export { nothing as a, nothing as c, nothing as i, nothing as l, nothing as n, nothing as o, nothing as r, nothing as s, nothing as t }
