// Home page entry. The landing page is static apart from its two lists; no Firebase calls, no AI.
import "./styles/tokens.css";
import "./home/home.css";
import { renderDemos, renderTryRepos } from "./home/demos.js";

const demos = document.getElementById("demo-list");
const tryList = document.getElementById("try-list");
if (demos) renderDemos(demos);
if (tryList) renderTryRepos(tryList);
