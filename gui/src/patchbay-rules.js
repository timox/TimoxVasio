export const permitted = (sourceKind, destinationKind) =>
    sourceKind === 'physical-input' ? ['virtual-input', 'wasapi-render', 'native-destination'].includes(destinationKind) :
        ['native-source', 'wasapi-capture'].includes(sourceKind)
            ? ['physical-output', 'virtual-input', 'wasapi-render', 'native-destination'].includes(destinationKind)
            : sourceKind === 'virtual-output' &&
                ['physical-output', 'virtual-input', 'wasapi-render', 'native-destination'].includes(destinationKind);

export const meterPeakDbfs = meter => meter?.displayPeakDbfs ?? meter?.peakDbfs;
export const processName = group => group.label.split(' · ')[0].trim().toLocaleLowerCase();
