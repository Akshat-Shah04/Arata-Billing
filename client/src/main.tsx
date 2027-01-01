import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./auth";
import Backdrop from "./components/Backdrop";
import Caught from "./components/Caught";
import { initTheme } from "./theme";
import "@fontsource-variable/inter/wght.css";
import "./styles.css";
import "./look.css";

initTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <Caught where=""><App /></Caught>
        <Backdrop />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
