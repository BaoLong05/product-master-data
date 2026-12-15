declare module 'virtual:ui-strings' {
  /** Interface text per language, from the API's Resources/Ui*.resx files. */
  const strings: Record<'vi' | 'en' | 'ko', Record<string, string>>
  export default strings
}
