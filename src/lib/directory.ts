/**
 * The emergency and support directory. Entries link their source where we have one.
 * Only entries read on a current official page get the "checked" badge. An old page's date shows in its source line.
 * None of these services is run by Gharmatch.
 */
export type Verification = "CHECKED" | "CHECKED_OLD_SOURCE" | "NOT_YET_CHECKED";

export interface DirectoryEntry {
  name: string;
  number?: string;
  what: string;
  operator: string;
  source?: { label: string; url: string; pageDate?: string };
  /** The date we read the source, ISO. Absent when we have not checked. */
  checkedOn?: string;
  status: Verification;
  caution?: string;
}

const CHECKED_ON = "2026-11-08";

export const DIRECTORY: DirectoryEntry[] = [
  {
    name: "Women Helpline, Gujarat (Abhayam)",
    number: "181",
    what: "Toll-free helpline for women who need information, guidance or help. Works from any district.",
    operator: "Women and Child Development Department, Government of Gujarat",
    source: { label: "wcd.gujarat.gov.in, Abhayam 181 page (published 31 Jan 2023)", url: "https://wcd.gujarat.gov.in/initiativedetails?id=280" },
    checkedOn: CHECKED_ON,
    status: "CHECKED",
  },
  {
    name: "Child Helpline",
    number: "1098",
    what: "Helpline for children in need of care and protection.",
    operator: "Ahmedabad district administration listing",
    source: { label: "ahmedabad.nic.in, Emergencies Help Line", url: "https://ahmedabad.nic.in/helpline/", pageDate: "Page says last updated 30.03.2020" },
    checkedOn: CHECKED_ON,
    status: "CHECKED_OLD_SOURCE",
  },
  {
    name: "Ambulance",
    number: "108",
    what: "Ambulance helpline. The same district page also lists 102.",
    operator: "Ahmedabad district administration listing",
    source: { label: "ahmedabad.nic.in, Emergencies Help Line", url: "https://ahmedabad.nic.in/helpline/", pageDate: "Page says last updated 30.03.2020" },
    checkedOn: CHECKED_ON,
    status: "CHECKED_OLD_SOURCE",
  },
  {
    name: "Crime Stopper",
    number: "1090",
    what: "Listed as the Crime Stopper helpline on the Ahmedabad district page.",
    operator: "Ahmedabad district administration listing",
    source: { label: "ahmedabad.nic.in, Emergencies Help Line", url: "https://ahmedabad.nic.in/helpline/", pageDate: "Page says last updated 30.03.2020" },
    checkedOn: CHECKED_ON,
    status: "CHECKED_OLD_SOURCE",
  },
  {
    name: "National emergency number",
    number: "112",
    what: "Single emergency number for police, fire and ambulance across India.",
    operator: "Government of India (112 India)",
    source: { label: "112.gov.in", url: "https://112.gov.in/" },
    status: "NOT_YET_CHECKED",
  },
  {
    name: "Women police helpline",
    number: "1091",
    what: "Police helpline for women in distress.",
    operator: "Police",
    status: "NOT_YET_CHECKED",
  },
  {
    name: "Cyber financial fraud",
    number: "1930",
    what: "Report online payment fraud as early as you can.",
    operator: "Government of India",
    status: "NOT_YET_CHECKED",
  },
  {
    name: "Sankat Sakhi app",
    what: "Government of Gujarat app that gives information on women's support schemes and can call 181 directly. Works offline, according to the department.",
    operator: "Women and Child Development Department, Government of Gujarat",
    source: { label: "wcd.gujarat.gov.in, Sankat Sakhi page (published 1 Aug 2022)", url: "https://wcd.gujarat.gov.in/initiativedetails?id=267" },
    checkedOn: CHECKED_ON,
    status: "CHECKED",
    caution: "Search for it by name in your phone's app store and check the publisher.",
  },
  {
    name: "Sakhi One Stop Centres (Ahmedabad and Gandhinagar)",
    what: "Government centres that support women affected by violence.",
    operator: "Women and Child Development Department, Government of Gujarat",
    source: { label: "wcd.gujarat.gov.in, Sakhi One Stop Centre page", url: "https://wcd.gujarat.gov.in/initiativedetails?id=268" },
    checkedOn: CHECKED_ON,
    status: "NOT_YET_CHECKED",
    caution: "Ask 181 for the centre nearest you.",
  },
  {
    name: "Women and Child Development office, Gandhinagar",
    what: "The department's head office. This is an office, not an emergency line.",
    operator: "Government of Gujarat",
    source: { label: "wcd.gujarat.gov.in", url: "https://wcd.gujarat.gov.in/" },
    checkedOn: CHECKED_ON,
    status: "CHECKED",
    caution: "Block No. 9, 8th Floor, New Sachivalaya, Gandhinagar. Office phone shown on the site: 079-232-57942.",
  },
];
