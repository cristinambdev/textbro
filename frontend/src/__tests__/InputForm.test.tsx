// Behavioral tests for the teacher form (US1/US5) and the 12,000-character cap.
// InputForm is controlled, so this harness applies onChange / onClearText /
// onClearFile the same way App.tsx does. The assertions watch the screen:
// a callback-only check would pass even if the textarea kept the old passage.
// Affects: frontend/src/components/InputForm.tsx and frontend/src/App.tsx.

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  IMAGE_TOO_LARGE_MESSAGE,
  MAX_IMAGE_BYTES,
  MAX_SOURCE_CHARS,
  SOURCE_TOO_LONG_MESSAGE,
} from "../services/adaptApi";
import type { AdaptationFormState } from "../types/textbro";
import { InputForm } from "../components/InputForm";

// --- Fixtures ---

// Same defaults as App.tsx INITIAL_FORM_STATE. Clear actions must not snap
// a teacher back to these after they have changed a dropdown or a checkbox.
const EMPTY_FORM: AdaptationFormState = {
  text: "",
  file: null,
  grade: "Åk 7–9",
  subject: "SO / NO",
  text_language: "Svenska",
  support_language: "Svenska",
  text_mode: "simplified",
  include_glossary: true,
  include_questions: true,
  include_sentence_starters: true,
};

// Exact notice from InputForm. The en dash is part of the sentence the teacher reads.
const FILE_WINS_NOTICE =
  "Du har både klistrat in text och valt en fil – filen används.";

type FormUser = ReturnType<typeof userEvent.setup>;

// --- Harness ---

// Render a stateful form. The clear reducers match App.tsx: text and file
// are independent, and grade, subject, language, mode, and scaffolds are not
// in those reducers.
// @param initial Fields that differ from the empty default, if any.
// @returns The testing-library user, the submit spy, and the render result.
function renderInputForm(initial: Partial<AdaptationFormState> = {}) {
  const onSubmit = vi.fn();
  const user = userEvent.setup();

  function Harness() {
    const [formState, setFormState] = useState<AdaptationFormState>({
      ...EMPTY_FORM,
      ...initial,
    });

    return (
      <InputForm
        formState={formState}
        isLoading={false}
        onChange={(updated) => {
          setFormState((current) => ({ ...current, ...updated }));
        }}
        onClearText={() => {
          setFormState((current) => ({ ...current, text: "" }));
        }}
        onClearFile={() => {
          setFormState((current) => ({ ...current, file: null }));
        }}
        onSubmit={onSubmit}
      />
    );
  }

  return { user, onSubmit, ...render(<Harness />) };
}

//*******************************************************************************

// Move every class control off its default so a full state reset would show.
// @param user User-event session from renderInputForm.
async function chooseClassSettings(user: FormUser): Promise<void> {
  await user.selectOptions(screen.getByLabelText("Årskurs / nivå"), "Gymnasiet");
  await user.selectOptions(screen.getByLabelText("Ämne"), "Matematik");
  await user.selectOptions(screen.getByLabelText("Textens språk"), "Engelska");
  await user.selectOptions(screen.getByLabelText("Språk för stöd"), "Målspråket");
  await user.click(screen.getByRole("radio", { name: /Originaltext/ }));
  await user.click(screen.getByRole("checkbox", { name: "Meningsstartare" }));
  await user.click(screen.getByRole("checkbox", { name: /Ordlista/ }));
}

//*******************************************************************************

// The clear buttons must leave the controls chooseClassSettings touched.
function expectClassSettingsKept(): void {
  expect(screen.getByLabelText("Årskurs / nivå")).toHaveValue("Gymnasiet");
  expect(screen.getByLabelText("Ämne")).toHaveValue("Matematik");
  expect(screen.getByLabelText("Textens språk")).toHaveValue("Engelska");
  expect(screen.getByLabelText("Språk för stöd")).toHaveValue("Målspråket");
  expect(screen.getByRole("radio", { name: /Originaltext/ })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Meningsstartare" })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Läsförståelsefrågor" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: /Ordlista/ })).not.toBeChecked();
}

//*******************************************************************************

// The visible "Välj fil" label owns the native input. CSS clips that input
// in the app; tests still upload through it.
// @param user User-event session from renderInputForm.
// @param filename Name the chip should show after the change event.
// @returns The file input, so a later clear can assert the picker was emptied.
async function uploadSourceFile(user: FormUser, filename: string): Promise<HTMLInputElement> {
  const fileInput = screen.getByLabelText(/Välj fil/);
  if (!(fileInput instanceof HTMLInputElement)) {
    throw new Error("Välj fil is not a file input");
  }

  await user.upload(
    fileInput,
    new File(["kalla"], filename, { type: "application/octet-stream" }),
  );
  return fileInput;
}

//*******************************************************************************
// --- Tests ---

describe("InputForm", () => {
  it("does not submit an empty source", async () => {
    const { user, onSubmit } = renderInputForm();
    const submit = screen.getByRole("button", { name: "Anpassa" });
    const form = submit.closest("form");
    if (form === null) {
      throw new Error("Anpassa is not inside a form");
    }

    expect(submit).toBeDisabled();
    fireEvent.submit(form);
    expect(onSubmit).not.toHaveBeenCalled();

    // Spaces are not a passage. trim() is what the disabled button uses.
    await user.type(screen.getByRole("textbox", { name: "Källtext" }), "   ");
    expect(submit).toBeDisabled();
    fireEvent.submit(form);
    expect(onSubmit).not.toHaveBeenCalled();

    await user.clear(screen.getByRole("textbox", { name: "Källtext" }));
    await user.type(screen.getByRole("textbox", { name: "Källtext" }), "Vatten avdunstar.");
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("clears pasted text with Rensa text and keeps class settings", async () => {
    const { user } = renderInputForm();
    await user.type(screen.getByRole("textbox", { name: "Källtext" }), "Fotosyntesen ger energi.");
    await uploadSourceFile(user, "kretslopp.pdf");
    await chooseClassSettings(user);

    await user.click(screen.getByRole("button", { name: "Rensa text" }));

    expect(screen.getByRole("textbox", { name: "Källtext" })).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Rensa text" })).not.toBeInTheDocument();
    expect(screen.getByText("kretslopp.pdf")).toBeInTheDocument();
    expect(screen.queryByText(FILE_WINS_NOTICE)).not.toBeInTheDocument();
    expectClassSettingsKept();
  });

  it("removes only the upload with Ta bort fil", async () => {
    const { user } = renderInputForm();
    await user.type(screen.getByRole("textbox", { name: "Källtext" }), "En inklistrad text.");
    const fileInput = await uploadSourceFile(user, "kapitel.docx");
    await chooseClassSettings(user);

    expect(screen.getByText(FILE_WINS_NOTICE)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ta bort fil" }));

    expect(screen.queryByText("kapitel.docx")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ta bort fil" })).not.toBeInTheDocument();
    expect(fileInput.files).toHaveLength(0);
    expect(screen.getByRole("textbox", { name: "Källtext" })).toHaveValue("En inklistrad text.");
    expect(screen.queryByText(FILE_WINS_NOTICE)).not.toBeInTheDocument();
    expectClassSettingsKept();
  });

  it("warns that an uploaded file wins over pasted text", async () => {
    const { user } = renderInputForm();
    await user.type(screen.getByRole("textbox", { name: "Källtext" }), "En inklistrad text.");
    expect(screen.queryByText(FILE_WINS_NOTICE)).not.toBeInTheDocument();

    await uploadSourceFile(user, "kapitel.docx");
    expect(screen.getByText(FILE_WINS_NOTICE)).toBeInTheDocument();
  });

  it("blocks a paste longer than 12 000 characters", async () => {
    const { user, onSubmit } = renderInputForm({
      text: "a".repeat(MAX_SOURCE_CHARS + 1),
    });
    const submit = screen.getByRole("button", { name: "Anpassa" });
    const form = submit.closest("form");
    if (form === null) {
      throw new Error("Anpassa is not inside a form");
    }

    expect(screen.getByText("12 001 / 12 000 tecken")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(SOURCE_TOO_LONG_MESSAGE);
    expect(submit).toBeDisabled();
    fireEvent.submit(form);
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Rensa text" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("12 001 / 12 000 tecken")).not.toBeInTheDocument();
    expect(submit).toBeDisabled();
  });

  it("submits a paste of exactly 12 000 characters", async () => {
    const { user, onSubmit } = renderInputForm({
      text: "a".repeat(MAX_SOURCE_CHARS),
    });

    expect(screen.getByText("12 000 / 12 000 tecken")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Anpassa" });
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("accepts a png and a jpg page photo", async () => {
    const { user, onSubmit } = renderInputForm();
    const fileInput = screen.getByLabelText(/Välj fil/);
    expect(fileInput).toHaveAttribute(
      "accept",
      ".txt,.pdf,.docx,.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp",
    );
    expect(
      screen.getByText(/Tillåtna format:.*\.jpg, \.png och \.webp/),
    ).toBeInTheDocument();

    await user.upload(
      fileInput,
      new File(["png-page"], "sida.png", { type: "image/png" }),
    );
    expect(screen.getByText("sida.png")).toBeInTheDocument();
    expect(screen.queryByText(IMAGE_TOO_LARGE_MESSAGE)).not.toBeInTheDocument();

    await user.upload(
      fileInput,
      new File(["jpg-page"], "sida.jpg", { type: "image/jpeg" }),
    );
    expect(screen.getByText("sida.jpg")).toBeInTheDocument();
    expect(screen.queryByText("sida.png")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Anpassa" }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("blocks an image larger than 5 MB before submit", async () => {
    const { user, onSubmit } = renderInputForm();
    const fileInput = screen.getByLabelText(/Välj fil/);
    const oversized = new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], "stor.png", {
      type: "image/png",
    });

    await user.upload(fileInput, oversized);

    expect(screen.getByText("stor.png")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(IMAGE_TOO_LARGE_MESSAGE);
    const submit = screen.getByRole("button", { name: "Anpassa" });
    expect(submit).toBeDisabled();
    const form = submit.closest("form");
    if (form === null) {
      throw new Error("Anpassa is not inside a form");
    }
    fireEvent.submit(form);
    expect(onSubmit).not.toHaveBeenCalled();

    await user.upload(
      fileInput,
      new File([new Uint8Array(MAX_IMAGE_BYTES)], "lagom.jpg", { type: "image/jpeg" }),
    );
    expect(screen.queryByText(IMAGE_TOO_LARGE_MESSAGE)).not.toBeInTheDocument();
    expect(submit).toBeEnabled();
  });

  it("still submits when a file replaces an oversized paste", async () => {
    const { user, onSubmit } = renderInputForm({
      text: "a".repeat(MAX_SOURCE_CHARS + 1),
    });

    await uploadSourceFile(user, "kort.txt");

    expect(screen.queryByText(SOURCE_TOO_LONG_MESSAGE)).not.toBeInTheDocument();
    expect(screen.getByText(FILE_WINS_NOTICE)).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Anpassa" });
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(onSubmit).toHaveBeenCalledOnce();
  });
});
