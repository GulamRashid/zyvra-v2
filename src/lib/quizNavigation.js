export function installResumePromptBackHandler(windowObject, {
  getActiveModals,
  closeConfirmSubmit,
  closeInstructionsModal,
  restoreResumePromptSentinel,
  navigateToReturn,
}) {
  const handlePopState = (event) => {
    event.stopImmediatePropagation();
    const modals = getActiveModals();

    if (modals.confirmSubmit) {
      closeConfirmSubmit();
      restoreResumePromptSentinel();
      return;
    }

    if (modals.showInstructionsModal) {
      closeInstructionsModal();
      restoreResumePromptSentinel();
      return;
    }

    navigateToReturn();
  };

  windowObject.addEventListener('popstate', handlePopState, true);
  return () => windowObject.removeEventListener('popstate', handlePopState, true);
}
