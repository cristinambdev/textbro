// Root view for Textbro's E-level worksheet generator.
// Affects: frontend/src/main.tsx (mounts this component).

// Render the application shell. Later screens plug in under this main element.
//
// @returns The top-level page heading for the worksheet generator.
export function App() {
  return (
    <main>
      <h1>Textbro</h1>
      <p>Anpassa skoltexter till E-nivå.</p>
    </main>
  );
}
//*****************************

export default App;
