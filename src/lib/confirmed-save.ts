// Forms must await this before closing, clearing a draft, or showing success.
// Callbacks reject on unconfirmed writes; displaying the error is not success.
export async function confirmSave(operation: () => Promise<unknown>): Promise<boolean> {
  try { await operation(); return true; }
  catch (error) {
    window.alert('未确认保存，草稿已保留。 Save was not confirmed; your draft has been kept.\n' + (error instanceof Error ? error.message : 'Please reload saved data before retrying.'));
    return false;
  }
}
