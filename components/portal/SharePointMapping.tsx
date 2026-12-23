export default function SharePointMapping() {
  return <section aria-label="SharePoint files">
    <p>Each project has its own SharePoint folder. Files saved in that folder, or in its subfolders, appear on that project in the portal.</p>
    <h3>Choose the project’s folder</h3>
    <p>The portal looks for a folder that matches the project and organization names. If it can’t find one clear match, set it yourself:</p>
    <ol>
      <li>In SharePoint, open <strong>SBD Files, Shared Documents, Comm - Remodels</strong> and copy the link to the project’s folder.</li>
      <li>In the portal, open the project and choose <strong>Edit project details</strong>.</li>
      <li>Paste the link into <strong>SharePoint folder</strong> and save.</li>
    </ol>
    <p>A folder for each project is simplest. If the sheet has a Portal Files Folder column, you can put the link there instead.</p>
    <h3>When projects share a folder</h3>
    <p>Projects of the same organization can share one folder. The portal suggests which project each file belongs to, from quote numbers, file names and subfolders. Open a project’s <strong>Files</strong> to approve or reject each file or subfolder for that project. New files wait there until you decide. Projects of different clients can never share a folder.</p>
    <p>To get good suggestions, put the quote number in the file name, or keep each project’s files in a subfolder named after it.</p>
    <h3>Where each kind of file goes</h3>
    <p>The portal sorts files by their names and subfolders. The subfolder names below are suggestions.</p>
    <div className="portal-tracker-scroll"><table><thead><tr><th scope="col">Kind of file</th><th scope="col">Where clients see it</th><th scope="col">What to do</th></tr></thead><tbody>
      <tr><td>Presentations</td><td data-label="Clients see it in">Presentation</td><td>Save a PowerPoint file, or put “Presentation” in the name. Clients see it automatically.</td></tr>
      <tr><td>Quotes</td><td data-label="Clients see it in">Quote &amp; approval, once sent</td><td>Put “Quote” or “Proposal” in the file or folder name, or upload it on the project’s Quote &amp; approval page. Choose <strong>Send to client</strong> there when it is ready.</td></tr>
      <tr><td>Contracts</td><td data-label="Clients see it in">Documents, once shown</td><td>Choose <strong>Show to clients</strong> in Documents when it is ready.</td></tr>
      <tr><td>Invoices</td><td data-label="Clients see it in">Documents, once shown</td><td>Choose <strong>Show to clients</strong> in Documents when it is ready.</td></tr>
      <tr><td>Share External</td><td data-label="Clients see it in">Documents</td><td>Use this subfolder only for files clients may see. Ordinary documents here appear automatically. Quotes, contracts and financial files still start hidden.</td></tr>
    </tbody></table></div>
    <p>Floor plans, drawings and specifications can also appear in Documents automatically. Drafts, budgets, internal files, vendor files and archives are skipped or kept hidden.</p>
    <p>Photos are never shared automatically. Open the project’s <strong>Photos</strong> section, add a space, and choose its before and after photos.</p>
    <h3>Update a file</h3>
    <p>Replace the file in SharePoint and keep the same name and folder. The portal saves it as the new version and keeps its earlier copy.</p>
    <p>You can also save a separate file with a higher revision number, such as <code>Southland MC Presentation REV 2.pdf</code>. Keep the rest of the name the same.</p>
    <p>For a revised quote, choose <strong>Send to client</strong> again with the same quote number. To replace a contract or other file that started hidden, use <strong>Add file</strong> and choose <strong>New version of</strong> under <strong>This file is</strong>.</p>
    <h3>When files appear</h3>
    <p>The portal checks for new and changed files every minute. A large folder can take several checks. To check one project now, choose <strong>Check for updates</strong> in its Presentation or Documents section.</p>
  </section>;
}
