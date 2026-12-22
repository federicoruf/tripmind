import loadingIcon from "../assets/loading_icon_estrellas.svg";

const GENERATING_TEXT = "Generando itinerario…";

type GenerationLoaderProps = {
  visible: boolean;
};

// Takes the prompt box's place while an itinerary is being generated.
// The status region stays mounted and only its content changes, because
// screen readers announce changes inside a live region, not a region that
// appears already filled.
// The SVG animates itself, so reduced-motion users get the text instead
// (see .generation-loader in App.css).
export function GenerationLoader({ visible }: GenerationLoaderProps) {
  return (
    <div role="status" aria-live="polite">
      {visible && (
        <div className="generation-loader">
          <img className="generation-loader__icon" src={loadingIcon} alt="" aria-hidden="true" />
          <span className="generation-loader__text">{GENERATING_TEXT}</span>
        </div>
      )}
    </div>
  );
}
