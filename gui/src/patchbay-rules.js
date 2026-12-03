export const meterPeakDbfs = meter => meter?.displayPeakDbfs ?? meter?.peakDbfs;
export const processName = group => group.label.split(' · ')[0].trim().toLocaleLowerCase();
