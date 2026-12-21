export default function SharePointMapping() {
  return <section aria-label="SharePoint mapping">
    <h2>How SharePoint files get into a project</h2>
    <p><strong>The linked SharePoint folder determines which project gets the files.</strong> A file’s name helps decide whether it appears under Presentations, Quotes, Contracts or Documents within that project.</p>
    <h3>1. Link the right folder to the project</h3>
    <ol>
      <li>In SharePoint, find this project’s folder inside <strong>SBD Files → Shared Documents → Comm - Remodels</strong>. Copy the folder’s link.</li>
      <li>In the portal, open the project, choose <strong>Edit project details</strong>, paste the link into <strong>SharePoint folder</strong>, and save.</li>
      <li>Keep that project’s files inside the linked folder or its subfolders. Link the individual project folder, not a parent folder containing several projects.</li>
    </ol>
    <p>For example: if Southland is linked to its own SharePoint folder, files found there belong to Southland in the portal. Putting “Southland” in a filename somewhere else does not send it to Southland.</p>
    <p>If you leave the folder blank, the portal tries to find one using the project and client names. If it cannot find one clear match, you must link the folder yourself. You can also supply the folder through Smartsheet’s Portal Files Folder column, if that column is present.</p>
    <p>To check the link, open the project’s <strong>Presentation</strong> section, expand <strong>SharePoint folder &amp; import options</strong>, and select <strong>Open project folder</strong>. Hover over a published file to see its exact source path when source tooltips are on.</p>
    <p>Source library: <code>https://seniorbydesign.sharepoint.com/sites/SBDFiles/Shared Documents/Comm - Remodels</code></p>
    <h3>2. Add the files you want clients to see</h3>
    <p>You can use the subfolder names below to organize files inside the project folder. They are suggestions, not required names. The portal checks the filename and folders. Quotes, contracts and financial files need review even when filed with presentations.</p>
    <div className="portal-tracker-scroll"><table><thead><tr><th>File type / suggested subfolder</th><th>Where clients see it</th><th>What SBD needs to do</th></tr></thead><tbody>
      <tr><td>Presentations</td><td>Presentation</td><td>Save the finished file in the linked project folder. Use “Presentation” in its name, or use a PowerPoint file. The portal adds it automatically. Recognized FF&amp;E presentations also work.</td></tr>
      <tr><td>Quotes</td><td>Documents, labeled Quotes</td><td>Save the quote in the linked project folder. In the portal, open Documents, check for updates, open “files need review,” and choose Review file. Check the file, choose Quotes, then Publish file. Before asking the client to approve, select that document for the matching quote in the project’s Approvals section.</td></tr>
      <tr><td>Contracts</td><td>Documents, labeled Contracts</td><td>Save the contract in the linked project folder. In Documents, check for updates, open “files need review,” and choose Review file. Check the file, choose Contracts, then Publish file. It is not shared automatically.</td></tr>
      <tr><td>Invoices</td><td>Documents</td><td>There is no separate invoice section yet. Open the project’s Documents section, choose Add file, paste the invoice’s SharePoint file link, choose Documents, and Save file. Check the invoice is for this project before saving.</td></tr>
      <tr><td>Share External</td><td>Documents</td><td>Use this subfolder only for files ready for clients. Ordinary documents placed here appear automatically. Files named as quotes or contracts still need review. Invoices and other recognized financial files wait for review.</td></tr>
    </tbody></table></div>
    <p>Floor plans, drawings and specifications can also appear automatically under Documents. Drafts, budgets, internal files, vendor files and archived material are skipped or held for review. Keep private files out of Share External.</p>
    <p><strong>Adding a file manually?</strong> Open the correct portal project first. Choose a file inside the linked folder for the project you have open.</p>
    <h3>3. Update a PDF without losing earlier copies</h3>
    <p><strong>Easiest option:</strong> replace the existing PDF in SharePoint, keeping the same filename and folder. For files that sync automatically, the next check saves the changed PDF as the new portal version and keeps the earlier portal copy. Saving the same contents again does not add a duplicate.</p>
    <p>If you prefer separate PDFs, keep the descriptive name the same and increase the revision number: <code>Southland MC Presentation REV 1.pdf</code>, then <code>Southland MC Presentation REV 2.pdf</code>. The portal ignores revision labels and dates when grouping names. Keep room and document names consistent so separate documents stay separate.</p>
    <p><strong>Quotes and contracts still need SBD to publish each revision.</strong> Use Add file or Review file, and under <strong>This file is</strong> select <strong>New version of</strong> the earlier document. For a quote, confirm the new document in Approvals before asking for approval again.</p>
    <p>The portal keeps copies it has imported. It does not copy all older versions from SharePoint’s own version history.</p>
    <h3>Before and after photos</h3>
    <p>Photos are never shared automatically. Open the project’s <strong>Photos</strong> section, add a space, and choose its before and after photos from the linked folder or upload them. Clients see the space once it is saved with both.</p>
    <h3>When will changes appear?</h3>
    <p>The portal checks every 30 minutes and after Smartsheet sends an update. Files are copied in batches, so a backlog or connection problem can take longer. Use <strong>Check for updates</strong> in the project’s Presentation or Documents section to check now. Files that need review appear to clients only after SBD publishes them.</p>
    <p>If you rely on automatic folder matching, a new project folder can take up to six hours to be discovered. Paste its exact link into Edit project details to avoid that wait. The folder must match the project and cannot be shared with another active project.</p>
    <details><summary>Southland walkthrough for Gianna, Jackie and Tiffany</summary><ol>
      <li>Open Southland and confirm its linked folder. Southland’s actual folder spelling still needs to be checked in SharePoint.</li>
      <li>Open Contacts and invite the approved client addresses. Each person gets this project in addition to any access they already have.</li>
      <li>Save a presentation in the linked folder, choose Check for updates, and hover over the imported file to confirm where it came from.</li>
      <li>Replace that PDF, check again, and confirm the new copy and Earlier versions. Review and publish quotes and contracts separately.</li>
      <li>Sign in with a separate client account and verify the assigned projects and shared files. Project-viewer invitations do not grant quote approval rights.</li>
    </ol></details>
  </section>;
}
