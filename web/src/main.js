// App shell entry (placeholder home page until the Studio, library and viewer pages land).
import "./styles/tokens.css";
import { ready } from "./firebase/index.js";

const status = document.getElementById("status");
ready().then(r => { status.textContent = r.ok ? "Connected." : `Running with defaults (${r.reason}).`; });
