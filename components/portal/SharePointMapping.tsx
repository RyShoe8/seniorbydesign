export default function SharePointMapping() {
  return <section aria-label="SharePoint mapping">
    <h2>SharePoint mapping and file revisions</h2>
    <p>Source library: <code>https://seniorbydesign.sharepoint.com/sites/SBDFiles/Shared Documents/Comm - Remodels</code>. Each project uses its linked folder beneath this library. Check the project’s Presentation section for its actual linked folder; hover over a published file to see its exact source path.</p>
    <p>There are no four required subfolder names. The scanner walks the linked project folder and its subfolders. Filenames take priority over folder names. The names below are recommended conventions, not confirmation that Southland already has these folders.</p>
    <div className="portal-tracker-scroll"><table><thead><tr><th>Suggested project subfolder</th><th>Portal destination</th><th>Publishing rule</th></tr></thead><tbody>
      <tr><td>Presentations</td><td>Presentations</td><td>Automatic for presentation names, PowerPoint files and recognized FF&amp;E files.</td></tr>
      <tr><td>Quotes</td><td>Documents / Quotes</td><td>Quote or proposal files require SBD review and publication. Associate the correct revision with its quote before approval.</td></tr>
      <tr><td>Contracts</td><td>Documents / Contracts</td><td>Contract or agreement files require SBD review and publication.</td></tr>
      <tr><td>Invoices</td><td>No dedicated invoice category</td><td>Not automatically recognized as invoices. Review and publish under Documents if appropriate. An invoice inside Share External can qualify as a generic document.</td></tr>
      <tr><td>Share External</td><td>Documents</td><td>Generic client-facing documents import automatically unless their name indicates another category or excluded material.</td></tr>
    </tbody></table></div>
    <p>Recognized drawings, floor plans and specifications also import as Documents. Working, draft, internal, budget, vendor and archived material is excluded or held for review. Do not put private financial files in Share External.</p>
    <h3>Updating a PDF</h3>
    <p>For an automatically imported file, replace the PDF at the same SharePoint path to keep its identity clear. Changed contents become a new saved portal version; earlier portal copies remain available. Identical contents do not create another version. The portal imports the file’s current contents, not the entire SharePoint version-history archive.</p>
    <p>You may instead save a new PDF with the same descriptive base name and a higher REV number, such as Southland MC Presentation REV 2.pdf. The portal groups names after removing revision labels, dates and copy markers. Keep project, room and document names consistent; changing those may create a separate document. For quotes and contracts, review and publish every update manually, choosing the previous document as the version being replaced.</p>
    <p>Automatic checks run every 30 minutes and after Smartsheet webhook updates. Imports are processed in batches, so a backlog or connection error can take longer than one interval. Use the SharePoint sync control in the project to request a check now. Newly discovered project folders can take up to six hours to appear in the folder index; linking the exact project folder bypasses discovery.</p>
    <details><summary>Southland walkthrough for Gianna, Jackie and Tiffany</summary><ol>
      <li>As SBD staff, open Southland → Contacts and invite the approved client email addresses. Confirm this project is the intended access scope.</li>
      <li>Open Presentation, confirm the linked SharePoint folder, check for updates and review files awaiting publication.</li>
      <li>Hover over a published file to inspect its source path. Update a presentation PDF, check again, and confirm the current copy and Earlier versions.</li>
      <li>Review and publish quote or contract revisions explicitly; confirm the quote-document association before requesting client approval.</li>
      <li>Using a separate client account, verify that only authorized projects and shared files are visible. Project-viewer invitations do not grant quote approval rights.</li>
    </ol></details>
  </section>;
}
