export async function metaRegionBlocked(page) {
  return page
    .getByRole("heading", {
      name: /Meta AI (?:isn['’]t|is not) available (?:yet )?in your (?:country|region)/i,
    })
    .first()
    .isVisible();
}
