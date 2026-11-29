import { SelfvoiceStatusLine, useSelfvoice } from "./selfvoice";
import { SelfvoiceTest } from "./selfvoice-test";
import { SettingRow, useSettings } from "./settings-ui";

/** Settings › Voice rows for Selfvoice (§11.3): what it is, whether it is ready, and a test. */
export function SelfvoiceRows() {
  const { settings } = useSettings();
  const selfvoice = useSelfvoice();
  return (
    <>
      <SettingRow
        label="Selfvoice"
        help={
          selfvoice.error
            ? `Couldn't read Selfvoice: ${selfvoice.error.message}`
            : "English speech recognition that comes with CodeFactory. Nothing to download; it runs on this machine."
        }
        stacked
      >
        <SelfvoiceStatusLine status={selfvoice.data} />
      </SettingRow>
      <SettingRow label="Try it" help="Say a sentence after pressing Test." stacked>
        <SelfvoiceTest
          disabled={!selfvoice.data?.supported}
          language={settings.voice.dictation.language}
        />
      </SettingRow>
    </>
  );
}
