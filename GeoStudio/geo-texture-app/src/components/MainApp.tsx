"use client";

import React, { useState } from "react";
import Sidebar from "./Sidebar";
import TopNav from "./TopNav";
import ProfileViewer from "./ProfileViewer";
import MapSelector from "./MapSelector";
import styles from "./MainApp.module.css";

export default function MainApp() {
  const [activeMode, setActiveMode] = useState<"cloud" | "local">("cloud");
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [selectedEra, setSelectedEra] = useState<string | null>(null);
  const [selectedLithology, setSelectedLithology] = useState<string | null>(null);

  return (
    <div className={styles.appContainer}>
      <TopNav
        activeMode={activeMode}
        onModeChange={(mode) => {
          if (mode === activeMode) return;
          setActiveMode(mode);
          setResourcesOpen(mode === "local");
        }}
        resourcesOpen={resourcesOpen}
        onToggleResources={() => setResourcesOpen(open => !open)}
      />
      
      <div className={styles.contentArea}>
        <Sidebar
          key={activeMode}
          open={resourcesOpen}
          svgMode={activeMode === "local"}
          selectedEra={selectedEra} 
          onSelectEra={setSelectedEra} 
          selectedLithology={selectedLithology}
          onSelectLithology={setSelectedLithology}
        />
        
        <main className={styles.mainViewer}>
          {activeMode === "local" ? (
            <ProfileViewer 
              selectedEra={selectedEra} 
              selectedLithology={selectedLithology} 
            />
          ) : (
            <MapSelector />
          )}
        </main>
      </div>
    </div>
  );
}
